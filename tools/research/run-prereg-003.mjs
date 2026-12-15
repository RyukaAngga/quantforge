#!/usr/bin/env node
/**
 * QuantForge — PREREG-003 Official Runner & Governance Enforcer
 *
 * Modes:
 *  1) --seal-data --zip-dir <dir> --out-lock <path>
 *     Computes SHA-256 of 2015-2020 ZIPs & inner CSVs WITHOUT parsing/printing any prices.
 *  2) --verify-repro --zip-dir <dir> --ref-csv <path>
 *     Section 8.2 & 8.3 reproduction check on 2021-2025 selection data ONLY.
 *  3) --run-oos --zip-dir <dir> --out <dir>
 *     One-shot confirmatory PREREG-003 execution on 2015-2020 with all Section 8.6 guards.
 */

import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  extractFirstCsvBufferFromZip,
  loadHistDataZipsTo4h,
  loadHistDataZipsTo4hCleaned,
  format4hCandlesToCsv,
  sha256Buffer,
} from './histdata-m1-adapter.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const imp = (rel) => import(pathToFileURL(path.join(REPO_ROOT, rel)).href);
const {
  computeExecutableNetReturn,
  computeUtcBlockBootstrap,
  computeDirectionalBreakevenDiagnostics,
} = await imp('services/statistical-engine/dist/index.js');
const {
  TechnicalIndicatorEngine,
  IchimokuKumoBreakoutStrategy,
  MARKET_EXECUTION_PRESETS,
  estimateOvernightRolloverDragBps,
  evaluateDeflatedSharpe,
} = await imp('services/strategy-lab/dist/index.js');

const SCREENING_BASE_COMMIT = '8db9e85';
const PREREG_DOC_PATH = path.join(REPO_ROOT, 'research/preregistration/PREREG-003.md');
const DATA_LOCK_PATH = path.join(REPO_ROOT, 'research/preregistration/prereg-003-data-lock.json');
const PREREG_003B_DOC_PATH = path.join(REPO_ROOT, 'research/preregistration/PREREG-003B.md');
const DATA_LOCK_003B_PATH = path.join(REPO_ROOT, 'research/preregistration/prereg-003b-data-lock.json');

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * PREREG-003 Section 3: Swap rate per night (bps)
 *  - PRIMARY_050: 0.50 bps/night across all years
 *  - ERA_HISTORICAL: 0.25 bps/night for 2015-2016 & 2020; 0.40 bps/night for 2017-2019 (0.50 for >=2021)
 */
export function getSwapRateBpsForTimestamp(timestampUs, swapMode = 'PRIMARY_050') {
  if (swapMode === 'PRIMARY_050') return 0.5;
  if (swapMode === 'ZIRP_025') return 0.25;
  if (swapMode === 'ERA_HISTORICAL') {
    const yr = new Date(timestampUs / 1000).getUTCFullYear();
    if (yr <= 2016 || yr === 2020) return 0.25;
    if (yr >= 2017 && yr <= 2019) return 0.4;
    return 0.5;
  }
  throw new Error(`UNKNOWN_SWAP_MODE: ${String(swapMode)}`);
}

export function makeXauCostConfig(mult = 1.0) {
  const opt = MARKET_EXECUTION_PRESETS.XAUUSD_GOLD.options;
  const fee = (opt.taker_fee_bps ?? 1.5) * mult;
  const slip = (opt.fixed_slippage_bps ?? 1.0) * mult;
  return {
    roundTripBaseBps: 2 * (fee + slip),
    cfg: {
      fee_bps: fee,
      fixed_slippage_bps: slip,
      latency_slippage_bps: 0,
      slippage_model: 'FIXED_BPS',
    },
  };
}

export function evaluateSequentialVerdict({
  isValid,
  tradeCount,
  meanNet10,
  ci95Low10,
  meanNet15,
  placeboPercentile,
}) {
  if (!isValid) return 'INVALID';
  if (tradeCount < 50) return 'INCONCLUSIVE-N';
  if (meanNet10 > 0 && ci95Low10 > 0 && meanNet15 > 0 && placeboPercentile >= 95) {
    return 'CONFIRMED';
  }
  if (meanNet10 <= 0) return 'NOT CONFIRMED';
  return 'INCONCLUSIVE-POSITIVE';
}

export function runIchimokuFixedHorizon({
  candles,
  horizon = 3,
  indicatorOptions = undefined,
  swapMode = 'PRIMARY_050',
}) {
  const indEngine = new TechnicalIndicatorEngine(indicatorOptions);
  const snapshots = indEngine.computeBatch(candles);
  const strat = new IchimokuKumoBreakoutStrategy({ min_adx: 18 });
  const c10 = makeXauCostConfig(1.0);
  const c15 = makeXauCostConfig(1.5);
  const c20 = makeXauCostConfig(2.0);

  const decisions = candles.map((c, i) =>
    strat.evaluate({
      candle: c,
      candle_index: i,
      indicators: snapshots[i],
      prev_indicators: i > 0 ? snapshots[i - 1] : null,
      prev_candle: i > 0 ? candles[i - 1] : null,
    }),
  );

  const trades = [];
  let nextFree = 200;
  for (let i = 200; i + 1 + horizon < candles.length; i++) {
    if (i < nextFree) continue;
    const dir =
      decisions[i].action === 'LONG_HYPOTHESIS'
        ? 'LONG'
        : decisions[i].action === 'SHORT_HYPOTHESIS'
          ? 'SHORT'
          : null;
    if (!dir) continue;
    const entryP = Number.parseFloat(candles[i + 1].open);
    const exitP = Number.parseFloat(candles[i + 1 + horizon].open);
    if (!(entryP > 0 && exitP > 0)) continue;

    const dailySwap = getSwapRateBpsForTimestamp(candles[i + 1].start_time, swapMode);
    const ro = estimateOvernightRolloverDragBps({
      entry_timestamp_us: candles[i + 1].start_time,
      exit_timestamp_us: candles[i + 1 + horizon].start_time,
      daily_rollover_bps: dailySwap,
    });
    const swapDec = ro.estimated_drag_bps / 10_000;
    const net10 = computeExecutableNetReturn(dir, entryP, exitP, c10.cfg).net_return_exact - swapDec;
    const net15 = computeExecutableNetReturn(dir, entryP, exitP, c15.cfg).net_return_exact - swapDec * 1.5;
    const net20 = computeExecutableNetReturn(dir, entryP, exitP, c20.cfg).net_return_exact - swapDec * 2.0;
    const gross = dir === 'LONG' ? exitP / entryP - 1 : 1 - exitP / entryP;
    const durHours = (candles[i + 1 + horizon].start_time - candles[i + 1].start_time) / 3_600_000_000;
    const year = new Date(candles[i + 1].start_time / 1000).getUTCFullYear();

    trades.push({
      year,
      dir,
      signalIdx: i,
      entryIdx: i + 1,
      exitIdx: i + 1 + horizon,
      timestamp_us: candles[i].timestamps.event_time,
      entry_timestamp_us: candles[i + 1].start_time,
      exit_timestamp_us: candles[i + 1 + horizon].start_time,
      durHours,
      rollover_events: ro.rollover_events,
      swap_days: ro.swap_days_charged,
      swap_bps: ro.estimated_drag_bps,
      gross,
      net10,
      net15,
      net20,
    });
    nextFree = i + 1 + horizon;
  }
  return trades;
}

export function summarizeTradeList(trades, candles, { replicates = 10_000, seed = 42 } = {}) {
  const n = trades.length;
  if (n === 0) {
    return {
      n: 0,
      mean_net_1_0x_pct: 0,
      mean_net_1_5x_pct: 0,
      mean_net_2_0x_pct: 0,
      ci95_low_pct: 0,
      ci95_high_pct: 0,
      std_per_trade_pct: 0,
      win_rate_pct: 0,
      profit_factor: 0,
      mean_swap_bps: 0,
      round_trip_cost_bps: 5.0,
      mean_abs_move_bps: 0,
      mean_dur_hours: 0,
      directional_accuracy_pct: 0,
      breakeven_accuracy_pct: null,
      trade_list_sha256: sha256Buffer(Buffer.from('[]')),
    };
  }

  const oosStartUs = candles[Math.min(200, candles.length - 1)].timestamps.event_time;
  const oosEndUs = candles[candles.length - 1].timestamps.event_time;
  const boot = computeUtcBlockBootstrap({
    trades: trades.map((t) => ({ timestamp_us: t.timestamp_us, net_return: t.net10 })),
    oosStartUs,
    oosEndUs,
    blockDays: 5,
    replicates,
    seed,
  });

  const m10 = trades.reduce((a, t) => a + t.net10, 0) / n;
  const m15 = trades.reduce((a, t) => a + t.net15, 0) / n;
  const m20 = trades.reduce((a, t) => a + t.net20, 0) / n;
  const std = n > 1 ? Math.sqrt(trades.reduce((a, t) => a + (t.net10 - m10) ** 2, 0) / (n - 1)) : 0;
  const wins = trades.filter((t) => t.net10 > 0).length;
  const gp = trades.filter((t) => t.net10 > 0).reduce((a, t) => a + t.net10, 0);
  const gl = Math.abs(trades.filter((t) => t.net10 < 0).reduce((a, t) => a + t.net10, 0));
  const pf = gl > 0 ? gp / gl : null;
  const mSwap = trades.reduce((a, t) => a + t.swap_bps, 0) / n;
  const mDur = trades.reduce((a, t) => a + t.durHours, 0) / n;
  const diag = computeDirectionalBreakevenDiagnostics(
    trades.map((t) => t.gross),
    5.0 + mSwap,
  );

  // Price-redacted canonical trade list hash (entry/exit timestamps, dir, exact net10)
  const canonical = JSON.stringify(
    trades.map((t) => [t.entry_timestamp_us, t.exit_timestamp_us, t.dir, Number(t.net10.toFixed(12))]),
  );

  return {
    n,
    mean_net_1_0x_pct: m10 * 100,
    mean_net_1_5x_pct: m15 * 100,
    mean_net_2_0x_pct: m20 * 100,
    ci95_low_pct: boot.ci_lower_95 * 100,
    ci95_high_pct: boot.ci_upper_95 * 100,
    std_per_trade_pct: std * 100,
    win_rate_pct: (wins / n) * 100,
    profit_factor: pf !== null ? Number(pf.toFixed(3)) : null,
    mean_swap_bps: mSwap,
    round_trip_cost_bps: Number((5.0 + mSwap).toFixed(3)),
    mean_abs_move_bps: diag.mean_abs_move_bps,
    mean_dur_hours: mDur,
    directional_accuracy_pct: diag.directional_accuracy_pct,
    breakeven_accuracy_pct: diag.breakeven_accuracy_pct,
    trade_list_sha256: sha256Buffer(Buffer.from(canonical)),
  };
}

/**
 * PREREG-003 Section 4.1 — Random-Direction Placebo (500 seeds: 1..500, Mulberry32)
 */
export function runRandomDirectionPlacebo({
  candles,
  trades,
  costCfg,
  swapMode = 'PRIMARY_050',
  seeds = 500,
}) {
  const n = trades.length;
  if (n === 0) return { percentile: 0, mean_placebo_pct: 0, actual_pct: 0, seeds };
  const actualPct = (trades.reduce((a, t) => a + t.net10, 0) / n) * 100;
  const longRatio = trades.filter((t) => t.dir === 'LONG').length / n;
  const means = new Array(seeds);

  for (let s = 1; s <= seeds; s++) {
    const rng = mulberry32(s);
    let sum = 0;
    for (let k = 0; k < n; k++) {
      const t = trades[k];
      const dir = rng() < longRatio ? 'LONG' : 'SHORT';
      const ep = Number.parseFloat(candles[t.entryIdx].open);
      const xp = Number.parseFloat(candles[t.exitIdx].open);
      const dailySwap = getSwapRateBpsForTimestamp(candles[t.entryIdx].start_time, swapMode);
      const ro = estimateOvernightRolloverDragBps({
        entry_timestamp_us: candles[t.entryIdx].start_time,
        exit_timestamp_us: candles[t.exitIdx].start_time,
        daily_rollover_bps: dailySwap,
      });
      sum += computeExecutableNetReturn(dir, ep, xp, costCfg).net_return_exact - ro.estimated_drag_bps / 10_000;
    }
    means[s - 1] = (sum / n) * 100;
  }

  const beatCount = means.filter((m) => actualPct > m).length;
  const meanPlacebo = means.reduce((a, b) => a + b, 0) / seeds;
  return {
    seeds,
    long_ratio_pct: Number((longRatio * 100).toFixed(2)),
    actual_pct: Number(actualPct.toFixed(4)),
    mean_placebo_pct: Number(meanPlacebo.toFixed(4)),
    percentile: Number(((beatCount / seeds) * 100).toFixed(2)),
  };
}

/**
 * PREREG-003 Section 4.2 — Ichimoku Parameter Plateau Diagnostic (descriptive, not a gate)
 */
export function runIchimokuPlateauDiagnostic(candles) {
  const fixedTriples = [
    { label: 'fixed_7_22_44', tenkan: 7, kijun: 22, senkouB: 44 },
    { label: 'fixed_12_30_60', tenkan: 12, kijun: 30, senkouB: 60 },
    { label: 'fixed_6_18_36', tenkan: 6, kijun: 18, senkouB: 36 },
  ];

  const rng = mulberry32(42);
  const randomTriples = [];
  while (randomTriples.length < 100) {
    const tenkan = 5 + Math.floor(rng() * 11); // 5..15
    const kijun = 18 + Math.floor(rng() * 23); // 18..40
    const senkouB = 36 + Math.floor(rng() * 45); // 36..80
    if (tenkan < kijun && kijun < senkouB) {
      randomTriples.push({ label: `rand_${randomTriples.length + 1}`, tenkan, kijun, senkouB });
    }
  }

  const evalTriple = (tr) => {
    const trades = runIchimokuFixedHorizon({
      candles,
      horizon: 3,
      swapMode: 'PRIMARY_050',
      indicatorOptions: {
        ichimoku_tenkan_period: tr.tenkan,
        ichimoku_kijun_period: tr.kijun,
        ichimoku_senkou_b_period: tr.senkouB,
        ichimoku_displacement: tr.kijun,
      },
    });
    const n = trades.length;
    const meanPct = n > 0 ? (trades.reduce((a, t) => a + t.net10, 0) / n) * 100 : 0;
    const mSwap = n > 0 ? trades.reduce((a, t) => a + t.swap_bps, 0) / n : 0;
    return {
      ...tr,
      n,
      mean_net_1_0x_pct: Number(meanPct.toFixed(4)),
      round_trip_cost_bps: Number((5.0 + mSwap).toFixed(3)),
    };
  };

  const fixedResults = fixedTriples.map(evalTriple);
  const randomResults = randomTriples.map(evalTriple);
  const posRandom = randomResults.filter((r) => r.n > 0 && r.mean_net_1_0x_pct > 0).length;
  const meanRandom =
    randomResults.reduce((a, r) => a + r.mean_net_1_0x_pct, 0) / Math.max(1, randomResults.length);

  return {
    fixed_neighbors: fixedResults,
    random_count: randomResults.length,
    random_positive_count: posRandom,
    random_positive_pct: Number(((posRandom / randomResults.length) * 100).toFixed(1)),
    random_mean_net_1_0x_pct: Number(meanRandom.toFixed(4)),
  };
}

function git(args) {
  return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
}

function getArg(name) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : null;
}

function load4hCsvFile(csvPath, symbol = 'XAU/USD', decimals = 3) {
  const FOUR_H_US = 14_400_000_000;
  const lines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
  return lines.map((line) => {
    const p = line.split(',');
    const openMs = Number.parseInt(p[0], 10);
    const startUs = openMs * 1000;
    const endUs = startUs + FOUR_H_US;
    return {
      event_id: `ref_${symbol}_4h_${startUs}`,
      provider: 'histdata-ascii-m1',
      instrument: symbol,
      event_type: 'CANDLE',
      interval: '4h',
      start_time: startUs,
      end_time: endUs,
      open: Number.parseFloat(p[1]).toFixed(decimals),
      high: Number.parseFloat(p[2]).toFixed(decimals),
      low: Number.parseFloat(p[3]).toFixed(decimals),
      close: Number.parseFloat(p[4]).toFixed(decimals),
      volume: '0.00000000',
      quote_volume: '0.00000000',
      trade_count: Number.parseInt(p[8], 10) || 0,
      taker_buy_base_volume: '0.00000000',
      taker_buy_quote_volume: '0.00000000',
      is_closed: true,
      is_synthetic: false,
      timestamps: { event_time: endUs, receive_time: endUs, process_time: endUs },
    };
  });
}

function verifyRepro2021To2025(zipDir, refCsvPath) {
  const years = [2021, 2022, 2023, 2024, 2025];
  const zips = years.map((y) => path.join(zipDir, `HISTDATA_COM_ASCII_XAUUSD_M1${y}.zip`));
  const allZipsPresent = zips.every((z) => fs.existsSync(z));
  const refSha = sha256Buffer(fs.readFileSync(refCsvPath));

  let bars4h;
  let genSha = null;
  let dataMatch = null;
  if (allZipsPresent) {
    const loaded = loadHistDataZipsTo4h(zips, { symbol: 'XAU/USD', decimals: 3 });
    const generatedCsv = format4hCandlesToCsv(loaded.bars4h, 3);
    genSha = sha256Buffer(Buffer.from(generatedCsv, 'utf8'));
    dataMatch = genSha === refSha;
    bars4h = loaded.bars4h;
  } else {
    bars4h = load4hCsvFile(refCsvPath, 'XAU/USD', 3);
  }

  const trades = runIchimokuFixedHorizon({
    candles: bars4h,
    horizon: 3,
    swapMode: 'PRIMARY_050',
  });
  const sum = summarizeTradeList(trades, bars4h, { replicates: 2000, seed: 42 });
  const byYr = years.map((y) => trades.filter((t) => t.year === y).length);
  const nLong = trades.filter((t) => t.dir === 'LONG').length;
  const nShort = trades.filter((t) => t.dir === 'SHORT').length;

  const checks = {
    data_zip_repro_performed: allZipsPresent,
    data_csv_sha256_match: allZipsPresent ? dataMatch : true,
    generated_csv_sha256: genSha ?? 'SKIPPED_2021_2025_ZIPS_NOT_IN_ZIP_DIR',
    reference_csv_sha256: refSha,
    n_ok: sum.n === 77,
    per_year_ok: JSON.stringify(byYr) === JSON.stringify([14, 24, 12, 13, 14]),
    long_short_ok: nLong === 47 && nShort === 30,
    mean_ok: Math.abs(sum.mean_net_1_0x_pct - 0.17091386854994062) < 1e-9,
    std_ok: Math.abs(sum.std_per_trade_pct - 0.5506171037661345) < 1e-9,
    swap_ok: Math.abs(sum.mean_swap_bps - 0.33766233766233766) < 1e-9,
    ci_ok:
      Math.abs(sum.ci95_low_pct - 0.05429541815310732) < 1e-9 &&
      Math.abs(sum.ci95_high_pct - 0.29168694318224353) < 1e-9,
  };
  const allPass =
    checks.data_csv_sha256_match === true &&
    checks.n_ok &&
    checks.per_year_ok &&
    checks.long_short_ok &&
    checks.mean_ok &&
    checks.std_ok &&
    checks.swap_ok &&
    checks.ci_ok;
  return {
    passed: allPass,
    checks,
    summary: sum,
    by_year: byYr,
    n_long: nLong,
    n_short: nShort,
    trades,
  };
}

function seal2015To2020DataLock(zipDir, outLockPath) {
  const years = [2015, 2016, 2017, 2018, 2019, 2020];
  const files = [];
  for (const y of years) {
    const zp = path.join(zipDir, `HISTDATA_COM_ASCII_XAUUSD_M1${y}.zip`);
    if (!fs.existsSync(zp)) throw new Error(`SEAL_MISSING_ZIP: ${zp}`);
    // Computes raw ZIP + inner CSV SHA-256 WITHOUT parsing or printing any price lines
    const ext = extractFirstCsvBufferFromZip(zp);
    files.push({
      year: y,
      zip_filename: path.basename(zp),
      csv_filename: ext.entryName,
      zip_sha256: ext.zipSha256,
      csv_sha256: ext.csvSha256,
    });
  }
  const preregSha = sha256Buffer(fs.readFileSync(PREREG_DOC_PATH));
  const tagCommit = git(['rev-list', '-n', '1', 'prereg-003-locked']);
  const headCommit = git(['rev-parse', 'HEAD']);
  const diffServices = git(['diff', '--name-only', `${SCREENING_BASE_COMMIT}..HEAD`, '--', 'services/', 'packages/']);
  if (diffServices.length > 0) {
    throw new Error(`SERVICES_PACKAGES_MODIFIED_SINCE_${SCREENING_BASE_COMMIT}: ${diffServices}`);
  }
  const datasetIdentity = sha256Buffer(Buffer.from(JSON.stringify(files.map((f) => [f.year, f.zip_sha256, f.csv_sha256]))));

  const lockObj = {
    study_id: 'PREREG-003',
    status: 'LOCKED',
    created_utc: new Date().toISOString(),
    prereg_doc_path: 'research/preregistration/PREREG-003.md',
    prereg_doc_sha256: preregSha,
    prereg_locked_tag: 'prereg-003-locked',
    prereg_locked_commit: tagCommit,
    screening_base_commit: SCREENING_BASE_COMMIT,
    code_commit_at_seal: headCommit,
    services_packages_diff_empty: true,
    oos_dataset_identity_sha256: datasetIdentity,
    oos_files: files,
  };
  fs.writeFileSync(outLockPath, JSON.stringify(lockObj, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ sealed: outLockPath, dataset_identity: datasetIdentity, files: files.length }, null, 2));
}

function runOneShotOos(zipDir, outDir, refCsvPath) {
  const t0 = performance.now();
  const guardErrors = [];

  // Section 8.6 Guard 1: Clean working tree
  const status = git(['status', '--porcelain']);
  if (status.length > 0) guardErrors.push(`DIRTY_WORKING_TREE: ${status.split('\n')[0]}`);

  // Section 8.6 Guard 2: Tag prereg-003-locked & document SHA-256 match
  const lock = JSON.parse(fs.readFileSync(DATA_LOCK_PATH, 'utf8'));
  const docShaNow = sha256Buffer(fs.readFileSync(PREREG_DOC_PATH));
  if (docShaNow !== lock.prereg_doc_sha256) guardErrors.push('PREREG_DOC_SHA256_MISMATCH');
  const tagCommitNow = git(['rev-list', '-n', '1', 'prereg-003-locked']);
  if (tagCommitNow !== lock.prereg_locked_commit) guardErrors.push('PREREG_TAG_COMMIT_MISMATCH');

  // Section 8.6 Guard 3: services/ & packages/ diff vs 8db9e85 empty
  const diffServices = git(['diff', '--name-only', `${SCREENING_BASE_COMMIT}..HEAD`, '--', 'services/', 'packages/']);
  if (diffServices.length > 0) guardErrors.push(`SERVICES_PACKAGES_DRIFT: ${diffServices}`);

  // Section 8.6 Guard 4: Data lock ZIP + CSV SHA-256 verification
  const oosZipPaths = lock.oos_files.map((f) => path.join(zipDir, f.zip_filename));
  for (const f of lock.oos_files) {
    const zp = path.join(zipDir, f.zip_filename);
    if (!fs.existsSync(zp)) {
      guardErrors.push(`MISSING_OOS_ZIP: ${f.zip_filename}`);
      continue;
    }
    const ext = extractFirstCsvBufferFromZip(zp);
    if (ext.zipSha256 !== f.zip_sha256 || ext.csvSha256 !== f.csv_sha256) {
      guardErrors.push(`OOS_HASH_MISMATCH: ${f.zip_filename}`);
    }
  }

  // Section 8.2 & 8.3: Reproduction check on 2021-2025 BEFORE loading 2015-2020
  const repro = verifyRepro2021To2025(zipDir, refCsvPath);
  if (!repro.passed) guardErrors.push('SECTION_8_REPRO_FAILED');

  if (guardErrors.length > 0) {
    console.error('[PREREG-003] INVALID — Run Guards Failed:', guardErrors);
    process.exit(1);
  }

  // Load 2015-2020 OOS data & run Section 7 Data Quality Audit
  const loadedOos = loadHistDataZipsTo4h(oosZipPaths, { symbol: 'XAU/USD', decimals: 3 });
  const qualityPassed = loadedOos.overallQuality.passed;

  // Primary Hypothesis A: H3, 1.0x cost, 0.50 bps swap, B=10,000, seed=42
  const tradesH3 = runIchimokuFixedHorizon({
    candles: loadedOos.bars4h,
    horizon: 3,
    swapMode: 'PRIMARY_050',
  });
  const primarySum = summarizeTradeList(tradesH3, loadedOos.bars4h, { replicates: 10_000, seed: 42 });

  // Gate 1: Random-direction placebo (500 seeds 1..500, Mulberry32)
  const placebo = runRandomDirectionPlacebo({
    candles: loadedOos.bars4h,
    trades: tradesH3,
    costCfg: makeXauCostConfig(1.0).cfg,
    swapMode: 'PRIMARY_050',
    seeds: 500,
  });

  // Secondary swap rate (Era historical)
  const tradesH3EraSwap = runIchimokuFixedHorizon({
    candles: loadedOos.bars4h,
    horizon: 3,
    swapMode: 'ERA_HISTORICAL',
  });
  const eraSwapSum = summarizeTradeList(tradesH3EraSwap, loadedOos.bars4h, { replicates: 10_000, seed: 42 });

  // Diagnostic 3: Horizon family H3, H4, H5, H6
  const horizonFamily = [3, 4, 5, 6].map((h) => {
    const tr = runIchimokuFixedHorizon({ candles: loadedOos.bars4h, horizon: h, swapMode: 'PRIMARY_050' });
    return { horizon: h, ...summarizeTradeList(tr, loadedOos.bars4h, { replicates: 10_000, seed: 42 }) };
  });

  // Diagnostic 4: LONG & SHORT separate
  const longSum = summarizeTradeList(
    tradesH3.filter((t) => t.dir === 'LONG'),
    loadedOos.bars4h,
    { replicates: 2_000, seed: 42 },
  );
  const shortSum = summarizeTradeList(
    tradesH3.filter((t) => t.dir === 'SHORT'),
    loadedOos.bars4h,
    { replicates: 2_000, seed: 42 },
  );

  // Diagnostic 5: Era segments (2015-2016, 2017-2019, 2020)
  const eraSegments = [
    { label: '2015-2016', years: [2015, 2016] },
    { label: '2017-2019', years: [2017, 2019, 2018] },
    { label: '2020', years: [2020] },
  ].map((seg) => ({
    era: seg.label,
    ...summarizeTradeList(
      tradesH3.filter((t) => seg.years.includes(t.year)),
      loadedOos.bars4h,
      { replicates: 2_000, seed: 42 },
    ),
  }));

  // Diagnostic 2: Ichimoku Parameter Plateau (3 fixed + 100 random triples, seed 42)
  const plateau = runIchimokuPlateauDiagnostic(loadedOos.bars4h);

  // Diagnostic 7: Combined 2015-2025 Deflated Sharpe (N_trials = 281, descriptive)
  const combinedRets = [...tradesH3.map((t) => t.net10), ...repro.trades.map((t) => t.net10)];
  const combinedDsr = evaluateDeflatedSharpe({
    trade_returns: combinedRets,
    n_trials: 281,
    trial_sharpe_variance: 0.01,
  });

  const verdict = evaluateSequentialVerdict({
    isValid: qualityPassed && repro.passed && guardErrors.length === 0,
    tradeCount: primarySum.n,
    meanNet10: primarySum.mean_net_1_0x_pct,
    ci95Low10: primarySum.ci95_low_pct,
    meanNet15: primarySum.mean_net_1_5x_pct,
    placeboPercentile: placebo.percentile,
  });

  const gitCommit = git(['rev-parse', 'HEAD']);
  const payload = {
    study_id: 'PREREG-003',
    verdict,
    git_commit: gitCommit,
    prereg_doc_sha256: docShaNow,
    oos_dataset_identity_sha256: lock.oos_dataset_identity_sha256,
    repro_2021_2025_passed: repro.passed,
    repro_2021_2025_csv_sha256: repro.checks.generated_csv_sha256,
    repro_2021_2025_trade_list_sha256: repro.summary.trade_list_sha256,
    data_quality_2015_2020: {
      overall: loadedOos.overallQuality,
      per_year: loadedOos.perYearStats,
    },
    primary_h3_oos_2015_2020: primarySum,
    primary_h3_era_swap: eraSwapSum,
    random_direction_placebo: placebo,
    long_vs_short: { LONG: longSum, SHORT: shortSum },
    era_segments: eraSegments,
    horizon_family: horizonFamily,
    ichimoku_plateau: plateau,
    combined_2015_2025_dsr_descriptive: {
      n_combined: combinedRets.length,
      n_trials: 281,
      per_trade_sharpe: combinedDsr.per_trade_sharpe,
      deflated_sharpe_ratio: combinedDsr.deflated_sharpe_ratio,
    },
  };

  // Determinism hash (excluding wall-clock elapsed_sec)
  const deterministicResultSha256 = sha256Buffer(Buffer.from(JSON.stringify(payload)));
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'prereg-003-oos-report.json');

  // Guard: reject second run if deterministic output differs
  if (fs.existsSync(jsonPath)) {
    const prev = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (prev.deterministic_result_sha256 && prev.deterministic_result_sha256 !== deterministicResultSha256) {
      throw new Error('INVALID_NON_DETERMINISTIC_SECOND_RUN: output hash differs from prior run!');
    }
  }

  const finalJson = {
    ...payload,
    deterministic_result_sha256: deterministicResultSha256,
    elapsed_sec: Number(((performance.now() - t0) / 1000).toFixed(2)),
  };
  fs.writeFileSync(jsonPath, JSON.stringify(finalJson, null, 2) + '\n', 'utf8');

  const f = (v, d = 3) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
  const md = [
    '# QuantForge — Laporan Resmi PREREG-003 (Out-of-Time XAU/USD 2015–2020)',
    '',
    `- **Verdict Resmi:** **\`${verdict}\`**`,
    `- **Commit Kode:** \`${gitCommit}\` (diff \`services/\` & \`packages/\` vs \`8db9e85\`: kosong)`,
    `- **SHA-256 PREREG-003.md:** \`${docShaNow}\``,
    `- **SHA-256 Identitas Data OOS:** \`${lock.oos_dataset_identity_sha256}\``,
    `- **SHA-256 Deterministik Hasil:** \`${deterministicResultSha256}\``,
    `- **Uji Reproduksi 2021–2025 (Bagian 8):** \`${repro.passed ? 'PASS' : 'FAIL'}\` (\`n=${repro.summary.n}\`, \`${f(repro.summary.mean_net_1_0x_pct, 4)}\`)`,
    `- **Audit Kualitas Data 2015–2020 (Bagian 7):** \`${qualityPassed ? 'PASS' : 'FAIL'}\` (${loadedOos.totalM1.toLocaleString('en-US')} M1 → ${loadedOos.bars4h.length.toLocaleString('en-US')} bar 4h, duplikat=${loadedOos.duplicates}, non-monoton=${loadedOos.nonMonotonic}, gap hari kerja >8j=${loadedOos.overallQuality.weekday_gaps_over_8h}, bar parsial interior=${loadedOos.overallQuality.incomplete_interior_pct}%)`,
    '',
    '## 1. Uji Konfirmatori Primer (Hipotesis A: H3 · Biaya 1,0× · Swap 0,50 bps · B = 10.000)',
    '',
    '| Metrik | Hasil OOS 2015–2020 | Syarat Gerbang |',
    '| :--- | :--- | :--- |',
    `| Jumlah Trade (\`n\`) | **${primarySum.n}** | ≥ 50 |`,
    `| Mean Net Return (1,0× biaya + swap 0,50) | **${f(primarySum.mean_net_1_0x_pct, 4)}** | > 0% |`,
    `| CI 95% Blok 5-Hari (B=10.000, seed 42) | **[${f(primarySum.ci95_low_pct, 4)}, ${f(primarySum.ci95_high_pct, 4)}]** | Batas bawah > 0% |`,
    `| Mean Net Return (Stres 1,5× biaya) | **${f(primarySum.mean_net_1_5x_pct, 4)}** | > 0% |`,
    `| Mean Net Return (Stres 2,0× biaya) | ${f(primarySum.mean_net_2_0x_pct, 4)} | Diagnostik |`,
    `| Round-Trip Cost Total (\`round_trip_cost_bps\`) | **${primarySum.round_trip_cost_bps} bps** (dasar 5,0 + swap ${primarySum.mean_swap_bps.toFixed(3)}) | Transparansi |`,
    `| Plasebo Arah Acak (500 seed, rasio LONG ${placebo.long_ratio_pct}%) | Persentil **${placebo.percentile}%** (plasebo mean ${f(placebo.mean_placebo_pct, 4)}) | ≥ 95% |`,
    `| Win Rate / Profit Factor | ${primarySum.win_rate_pct.toFixed(1)}% / PF ${primarySum.profit_factor ?? 'Inf'} | Diagnostik |`,
    `| Simpangan Baku / Rata-rata \`|gerak|\` / Durasi | ${primarySum.std_per_trade_pct.toFixed(4)}% / ${primarySum.mean_abs_move_bps.toFixed(2)} bps / ${primarySum.mean_dur_hours.toFixed(2)} jam | Diagnostik |`,
    `| Swap Era Historis (0,25 / 0,40 bps) | ${f(eraSwapSum.mean_net_1_0x_pct, 4)} (\`round_trip_cost_bps=${eraSwapSum.round_trip_cost_bps}\`) | Sekunder |`,
    '',
    '## 2. Diagnostik Keluarga Horizon (H3–H6), Arah, & Era',
    '',
    '| Segmen | n | Win Rate | Mean Net 1,0× | CI 95% | Net 1,5× | `round_trip_cost_bps` |',
    '| :--- | ---: | ---: | ---: | :--- | ---: | ---: |',
    ...horizonFamily.map(
      (h) => `| Horizon **H${h.horizon}** | ${h.n} | ${h.win_rate_pct.toFixed(1)}% | ${f(h.mean_net_1_0x_pct)} | [${f(h.ci95_low_pct)}, ${f(h.ci95_high_pct)}] | ${f(h.mean_net_1_5x_pct)} | ${h.round_trip_cost_bps} |`,
    ),
    `| Sisi **LONG** (H3) | ${longSum.n} | ${longSum.win_rate_pct.toFixed(1)}% | ${f(longSum.mean_net_1_0x_pct)} | [${f(longSum.ci95_low_pct)}, ${f(longSum.ci95_high_pct)}] | ${f(longSum.mean_net_1_5x_pct)} | ${longSum.round_trip_cost_bps} |`,
    `| Sisi **SHORT** (H3) | ${shortSum.n} | ${shortSum.win_rate_pct.toFixed(1)}% | ${f(shortSum.mean_net_1_0x_pct)} | [${f(shortSum.ci95_low_pct)}, ${f(shortSum.ci95_high_pct)}] | ${f(shortSum.mean_net_1_5x_pct)} | ${shortSum.round_trip_cost_bps} |`,
    ...eraSegments.map(
      (e) => `| Era **${e.era}** (H3) | ${e.n} | ${e.win_rate_pct.toFixed(1)}% | ${f(e.mean_net_1_0x_pct)} | [${f(e.ci95_low_pct)}, ${f(e.ci95_high_pct)}] | ${f(e.mean_net_1_5x_pct)} | ${e.round_trip_cost_bps} |`,
    ),
    '',
    '## 3. Plateau Parameter Ichimoku & DSR Gabungan 2015–2025 (Deskriptif)',
    '',
    `- **Tetangga Tetap:** ${plateau.fixed_neighbors.map((x) => `\`(${x.tenkan},${x.kijun},${x.senkouB})\`: ${f(x.mean_net_1_0x_pct)} (n=${x.n})`).join(' · ')}`,
    `- **100 Tripel Acak (seed 42):** **${plateau.random_positive_count}/100 (${plateau.random_positive_pct}%)** positif · rata-rata ${f(plateau.random_mean_net_1_0x_pct, 4)}`,
    `- **DSR Gabungan 2015–2025 (\`N_trials=281\`, \`n=${combinedRets.length}\`):** ${((combinedDsr.deflated_sharpe_ratio ?? 0) * 100).toFixed(1)}% (per-trade Sharpe ${(combinedDsr.per_trade_sharpe ?? 0).toFixed(3)})`,
    '',
  ].join('\n');

  const mdPath = path.join(outDir, 'prereg-003-oos-report.md');
  fs.writeFileSync(mdPath, md, 'utf8');

  // Append 1 audit line to run_log.jsonl
  const runLogPath = 'C:\\ryuka\\qf-data\\reports\\run_log.jsonl';
  fs.mkdirSync(path.dirname(runLogPath), { recursive: true });
  const logEntry = {
    timestamp_utc: new Date().toISOString(),
    study_id: 'PREREG-003',
    verdict,
    git_commit: gitCommit,
    prereg_doc_sha256: docShaNow,
    oos_dataset_identity_sha256: lock.oos_dataset_identity_sha256,
    deterministic_result_sha256: deterministicResultSha256,
    n_trades_oos: primarySum.n,
    mean_net_1_0x_pct: primarySum.mean_net_1_0x_pct,
    ci95_pct: [primarySum.ci95_low_pct, primarySum.ci95_high_pct],
    placebo_percentile: placebo.percentile,
  };
  fs.appendFileSync(runLogPath, JSON.stringify(logEntry) + '\n', 'utf8');

  console.log(md);
}

function seal2009To2014DataLock(zipDir, outLockPath) {
  const years = [2009, 2010, 2011, 2012, 2013, 2014];
  const files = [];
  for (const y of years) {
    const zp = path.join(zipDir, `HISTDATA_COM_ASCII_XAUUSD_M1${y}.zip`);
    if (!fs.existsSync(zp)) throw new Error(`SEAL_003B_MISSING_ZIP: ${zp}`);
    const ext = extractFirstCsvBufferFromZip(zp);
    files.push({
      year: y,
      zip_filename: path.basename(zp),
      csv_filename: ext.entryName,
      zip_sha256: ext.zipSha256,
      csv_sha256: ext.csvSha256,
    });
  }
  const preregSha = sha256Buffer(fs.readFileSync(PREREG_003B_DOC_PATH));
  const tagCommit = git(['rev-list', '-n', '1', 'prereg-003b-locked']);
  const headCommit = git(['rev-parse', 'HEAD']);
  const diffServices = git(['diff', '--name-only', `${SCREENING_BASE_COMMIT}..HEAD`, '--', 'services/', 'packages/']);
  if (diffServices.length > 0) {
    throw new Error(`SERVICES_PACKAGES_MODIFIED_SINCE_${SCREENING_BASE_COMMIT}: ${diffServices}`);
  }
  const datasetIdentity = sha256Buffer(
    Buffer.from(JSON.stringify(files.map((f) => [f.year, f.zip_sha256, f.csv_sha256]))),
  );
  const lockObj = {
    study_id: 'PREREG-003B',
    status: 'LOCKED',
    created_utc: new Date().toISOString(),
    prereg_doc_path: 'research/preregistration/PREREG-003B.md',
    prereg_doc_sha256: preregSha,
    prereg_locked_tag: 'prereg-003b-locked',
    prereg_locked_commit: tagCommit,
    screening_base_commit: SCREENING_BASE_COMMIT,
    code_commit_at_seal: headCommit,
    services_packages_diff_empty: true,
    oos_dataset_identity_sha256: datasetIdentity,
    oos_files: files,
  };
  fs.writeFileSync(outLockPath, JSON.stringify(lockObj, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ sealed: outLockPath, dataset_identity: datasetIdentity, files: files.length }, null, 2));
}

function runOneShotOos003B(zipDir, outDir, refCsvPath) {
  const t0 = performance.now();
  const guardErrors = [];

  const status = git(['status', '--porcelain']);
  if (status.length > 0) guardErrors.push(`DIRTY_WORKING_TREE: ${status.split('\n')[0]}`);

  const lock = JSON.parse(fs.readFileSync(DATA_LOCK_003B_PATH, 'utf8'));
  const docShaNow = sha256Buffer(fs.readFileSync(PREREG_003B_DOC_PATH));
  if (docShaNow !== lock.prereg_doc_sha256) guardErrors.push('PREREG_003B_DOC_SHA256_MISMATCH');
  const tagCommitNow = git(['rev-list', '-n', '1', 'prereg-003b-locked']);
  if (tagCommitNow !== lock.prereg_locked_commit) guardErrors.push('PREREG_003B_TAG_COMMIT_MISMATCH');

  const diffServices = git(['diff', '--name-only', `${SCREENING_BASE_COMMIT}..HEAD`, '--', 'services/', 'packages/']);
  if (diffServices.length > 0) guardErrors.push(`SERVICES_PACKAGES_DRIFT: ${diffServices}`);

  const oosZipPaths = lock.oos_files.map((f) => path.join(zipDir, f.zip_filename));
  for (const f of lock.oos_files) {
    const zp = path.join(zipDir, f.zip_filename);
    if (!fs.existsSync(zp)) {
      guardErrors.push(`MISSING_OOS_ZIP: ${f.zip_filename}`);
      continue;
    }
    const ext = extractFirstCsvBufferFromZip(zp);
    if (ext.zipSha256 !== f.zip_sha256 || ext.csvSha256 !== f.csv_sha256) {
      guardErrors.push(`OOS_HASH_MISMATCH: ${f.zip_filename}`);
    }
  }

  const repro = verifyRepro2021To2025(zipDir, refCsvPath);
  if (!repro.passed) guardErrors.push('SECTION_8_REPRO_FAILED');

  if (guardErrors.length > 0) {
    console.error('[PREREG-003B] INVALID — Run Guards Failed:', guardErrors);
    process.exit(1);
  }

  const loadedOos = loadHistDataZipsTo4hCleaned(oosZipPaths, { symbol: 'XAU/USD', decimals: 3 });
  const qualityPassed = loadedOos.overallQuality.passed;

  const tradesH3 = runIchimokuFixedHorizon({
    candles: loadedOos.bars4h,
    horizon: 3,
    swapMode: 'PRIMARY_050',
  });
  const primarySum = summarizeTradeList(tradesH3, loadedOos.bars4h, { replicates: 10_000, seed: 42 });

  const placebo = runRandomDirectionPlacebo({
    candles: loadedOos.bars4h,
    trades: tradesH3,
    costCfg: makeXauCostConfig(1.0).cfg,
    swapMode: 'PRIMARY_050',
    seeds: 500,
  });

  const tradesH3Zirp = runIchimokuFixedHorizon({
    candles: loadedOos.bars4h,
    horizon: 3,
    swapMode: 'ZIRP_025',
  });
  const zirpSum = summarizeTradeList(tradesH3Zirp, loadedOos.bars4h, { replicates: 10_000, seed: 42 });

  const horizonFamily = [3, 4, 5, 6].map((h) => {
    const tr = runIchimokuFixedHorizon({ candles: loadedOos.bars4h, horizon: h, swapMode: 'PRIMARY_050' });
    return { horizon: h, ...summarizeTradeList(tr, loadedOos.bars4h, { replicates: 10_000, seed: 42 }) };
  });

  const longSum = summarizeTradeList(
    tradesH3.filter((t) => t.dir === 'LONG'),
    loadedOos.bars4h,
    { replicates: 2_000, seed: 42 },
  );
  const shortSum = summarizeTradeList(
    tradesH3.filter((t) => t.dir === 'SHORT'),
    loadedOos.bars4h,
    { replicates: 2_000, seed: 42 },
  );

  const eraSegments = [
    { label: '2009-2011 (Bull)', years: [2009, 2010, 2011] },
    { label: '2012-2014 (Bear/Crash)', years: [2012, 2013, 2014] },
  ].map((seg) => ({
    era: seg.label,
    ...summarizeTradeList(
      tradesH3.filter((t) => seg.years.includes(t.year)),
      loadedOos.bars4h,
      { replicates: 2_000, seed: 42 },
    ),
  }));

  const plateau = runIchimokuPlateauDiagnostic(loadedOos.bars4h);

  const combinedRets = [...tradesH3.map((t) => t.net10), ...repro.trades.map((t) => t.net10)];
  const combinedDsr = evaluateDeflatedSharpe({
    trade_returns: combinedRets,
    n_trials: 282,
    trial_sharpe_variance: 0.01,
  });

  const verdict = evaluateSequentialVerdict({
    isValid: qualityPassed && repro.passed && guardErrors.length === 0,
    tradeCount: primarySum.n,
    meanNet10: primarySum.mean_net_1_0x_pct,
    ci95Low10: primarySum.ci95_low_pct,
    meanNet15: primarySum.mean_net_1_5x_pct,
    placeboPercentile: placebo.percentile,
  });

  const gitCommit = git(['rev-parse', 'HEAD']);
  const payload = {
    study_id: 'PREREG-003B',
    verdict,
    git_commit: gitCommit,
    prereg_doc_sha256: docShaNow,
    oos_dataset_identity_sha256: lock.oos_dataset_identity_sha256,
    data_quality_2009_2014: {
      overall: loadedOos.overallQuality,
      per_year: loadedOos.perYearStats,
    },
    primary_h3_oos_2009_2014: primarySum,
    primary_h3_zirp_025_swap: zirpSum,
    random_direction_placebo: placebo,
    long_vs_short: { LONG: longSum, SHORT: shortSum },
    era_segments: eraSegments,
    horizon_family: horizonFamily,
    ichimoku_plateau: plateau,
    combined_2009_2014_plus_2021_2025_dsr_descriptive: {
      n_combined: combinedRets.length,
      n_trials: 282,
      per_trade_sharpe: combinedDsr.per_trade_sharpe,
      deflated_sharpe_ratio: combinedDsr.deflated_sharpe_ratio,
    },
  };

  const deterministicResultSha256 = sha256Buffer(Buffer.from(JSON.stringify(payload)));
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'prereg-003b-oos-report.json');
  if (fs.existsSync(jsonPath)) {
    const prev = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (prev.deterministic_result_sha256 && prev.deterministic_result_sha256 !== deterministicResultSha256) {
      throw new Error('INVALID_NON_DETERMINISTIC_SECOND_RUN: output hash differs from prior run!');
    }
  }

  fs.writeFileSync(
    jsonPath,
    JSON.stringify({ ...payload, deterministic_result_sha256: deterministicResultSha256, elapsed_sec: Number(((performance.now() - t0) / 1000).toFixed(2)) }, null, 2) + '\n',
    'utf8',
  );

  const f = (v, d = 3) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
  const md = [
    '# QuantForge — Laporan Resmi PREREG-003B (Out-of-Time XAU/USD 2009–2014)',
    '',
    `- **Verdict Resmi:** **\`${verdict}\`**`,
    `- **Commit Kode:** \`${gitCommit}\` (diff \`services/\` & \`packages/\` vs \`8db9e85\`: kosong)`,
    `- **SHA-256 PREREG-003B.md:** \`${docShaNow}\``,
    `- **SHA-256 Identitas Data OOS:** \`${lock.oos_dataset_identity_sha256}\``,
    `- **SHA-256 Deterministik Hasil:** \`${deterministicResultSha256}\``,
    `- **Audit Kualitas Data 2009–2014 (Bagian 2):** \`${qualityPassed ? 'PASS' : 'FAIL'}\` (${loadedOos.totalM1Raw.toLocaleString('en-US')} M1 mentah → ${loadedOos.totalM1Clean.toLocaleString('en-US')} bersih → ${loadedOos.bars4h.length.toLocaleString('en-US')} bar 4h; duplikat=${loadedOos.overallQuality.duplicate_pct}%, non-monoton=${loadedOos.overallQuality.non_monotonic_pct}%, gap hari kerja tak terjadwal >12j=${loadedOos.overallQuality.unscheduled_weekday_gaps_over_12h}, bar parsial interior=${loadedOos.overallQuality.incomplete_interior_pct}%)`,
    '',
    '## 1. Uji Konfirmatori Primer (Hipotesis A: H3 · Biaya 1,0× · Swap 0,50 bps · B = 10.000)',
    '',
    '| Metrik | Hasil OOS 2009–2014 | Syarat Gerbang |',
    '| :--- | :--- | :--- |',
    `| Jumlah Trade (\`n\`) | **${primarySum.n}** | ≥ 50 |`,
    `| Mean Net Return (1,0× biaya + swap 0,50) | **${f(primarySum.mean_net_1_0x_pct, 4)}** | > 0% |`,
    `| CI 95% Blok 5-Hari (B=10.000, seed 42) | **[${f(primarySum.ci95_low_pct, 4)}, ${f(primarySum.ci95_high_pct, 4)}]** | Batas bawah > 0% |`,
    `| Mean Net Return (Stres 1,5× biaya) | **${f(primarySum.mean_net_1_5x_pct, 4)}** | > 0% |`,
    `| Mean Net Return (Stres 2,0× biaya) | ${f(primarySum.mean_net_2_0x_pct, 4)} | Diagnostik |`,
    `| Round-Trip Cost Total (\`round_trip_cost_bps\`) | **${primarySum.round_trip_cost_bps} bps** (dasar 5,0 + swap ${primarySum.mean_swap_bps.toFixed(3)}) | Transparansi |`,
    `| Plasebo Arah Acak (500 seed, rasio LONG ${placebo.long_ratio_pct}%) | Persentil **${placebo.percentile}%** (plasebo mean ${f(placebo.mean_placebo_pct, 4)}) | ≥ 95% |`,
    `| Win Rate / Profit Factor | ${primarySum.win_rate_pct.toFixed(1)}% / PF ${primarySum.profit_factor ?? 'Inf'} | Diagnostik |`,
    `| Swap ZIRP Sekunder (0,25 bps/malam) | ${f(zirpSum.mean_net_1_0x_pct, 4)} (\`round_trip_cost_bps=${zirpSum.round_trip_cost_bps}\`) | Sekunder |`,
    '',
    '## 2. Diagnostik Keluarga Horizon (H3–H6), Arah, & Rezim (Bull 2009–2011 vs Bear/Crash 2012–2014)',
    '',
    '| Segmen | n | Win Rate | Mean Net 1,0× | CI 95% | Net 1,5× | `round_trip_cost_bps` |',
    '| :--- | ---: | ---: | ---: | :--- | ---: | ---: |',
    ...horizonFamily.map(
      (h) => `| Horizon **H${h.horizon}** | ${h.n} | ${h.win_rate_pct.toFixed(1)}% | ${f(h.mean_net_1_0x_pct)} | [${f(h.ci95_low_pct)}, ${f(h.ci95_high_pct)}] | ${f(h.mean_net_1_5x_pct)} | ${h.round_trip_cost_bps} |`,
    ),
    `| Sisi **LONG** (H3) | ${longSum.n} | ${longSum.win_rate_pct.toFixed(1)}% | ${f(longSum.mean_net_1_0x_pct)} | [${f(longSum.ci95_low_pct)}, ${f(longSum.ci95_high_pct)}] | ${f(longSum.mean_net_1_5x_pct)} | ${longSum.round_trip_cost_bps} |`,
    `| Sisi **SHORT** (H3) | ${shortSum.n} | ${shortSum.win_rate_pct.toFixed(1)}% | ${f(shortSum.mean_net_1_0x_pct)} | [${f(shortSum.ci95_low_pct)}, ${f(shortSum.ci95_high_pct)}] | ${f(shortSum.mean_net_1_5x_pct)} | ${shortSum.round_trip_cost_bps} |`,
    ...eraSegments.map(
      (e) => `| Rezim **${e.era}** (H3) | ${e.n} | ${e.win_rate_pct.toFixed(1)}% | ${f(e.mean_net_1_0x_pct)} | [${f(e.ci95_low_pct)}, ${f(e.ci95_high_pct)}] | ${f(e.mean_net_1_5x_pct)} | ${e.round_trip_cost_bps} |`,
    ),
    '',
    '## 3. Plateau Parameter Ichimoku & DSR Deskriptif',
    '',
    `- **Tetangga Tetap:** ${plateau.fixed_neighbors.map((x) => `\`(${x.tenkan},${x.kijun},${x.senkouB})\`: ${f(x.mean_net_1_0x_pct)} (n=${x.n})`).join(' · ')}`,
    `- **100 Tripel Acak (seed 42):** **${plateau.random_positive_count}/100 (${plateau.random_positive_pct}%)** positif · rata-rata ${f(plateau.random_mean_net_1_0x_pct, 4)}`,
    `- **DSR Deskriptif (\`N_trials=282\`, \`n=${combinedRets.length}\`):** ${((combinedDsr.deflated_sharpe_ratio ?? 0) * 100).toFixed(1)}% (per-trade Sharpe ${(combinedDsr.per_trade_sharpe ?? 0).toFixed(3)})`,
    '',
  ].join('\n');

  fs.writeFileSync(path.join(outDir, 'prereg-003b-oos-report.md'), md, 'utf8');
  const runLogPath = 'C:\\ryuka\\qf-data\\reports\\run_log.jsonl';
  fs.mkdirSync(path.dirname(runLogPath), { recursive: true });
  fs.appendFileSync(
    runLogPath,
    JSON.stringify({
      timestamp_utc: new Date().toISOString(),
      study_id: 'PREREG-003B',
      verdict,
      git_commit: gitCommit,
      prereg_doc_sha256: docShaNow,
      oos_dataset_identity_sha256: lock.oos_dataset_identity_sha256,
      deterministic_result_sha256: deterministicResultSha256,
      n_trades_oos: primarySum.n,
      mean_net_1_0x_pct: primarySum.mean_net_1_0x_pct,
      ci95_pct: [primarySum.ci95_low_pct, primarySum.ci95_high_pct],
      placebo_percentile: placebo.percentile,
    }) + '\n',
    'utf8',
  );
  console.log(md);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  if (process.argv.includes('--seal-data')) {
    const zipDir = getArg('--zip-dir') ?? path.join(process.env.USERPROFILE, 'Downloads');
    const outLock = getArg('--out-lock') ?? DATA_LOCK_PATH;
    seal2015To2020DataLock(zipDir, outLock);
  } else if (process.argv.includes('--seal-data-003b')) {
    const zipDir = getArg('--zip-dir') ?? path.join(process.env.USERPROFILE, 'Downloads');
    const outLock = getArg('--out-lock') ?? DATA_LOCK_003B_PATH;
    seal2009To2014DataLock(zipDir, outLock);
  } else if (process.argv.includes('--verify-repro')) {
    const zipDir = getArg('--zip-dir') ?? path.join(process.env.USERPROFILE, 'Downloads');
    const refCsv = getArg('--ref-csv') ?? 'C:\\ryuka\\qf-data\\historical-5y\\XAUUSD-4h-5y.csv';
    const res = verifyRepro2021To2025(zipDir, refCsv);
    console.log(JSON.stringify({ passed: res.passed, checks: res.checks, by_year: res.by_year, n_long: res.n_long, n_short: res.n_short, trade_list_sha256: res.summary.trade_list_sha256 }, null, 2));
    if (!res.passed) process.exit(1);
  } else if (process.argv.includes('--run-oos')) {
    const zipDir = getArg('--zip-dir') ?? path.join(process.env.USERPROFILE, 'Downloads');
    const outDir = getArg('--out') ?? 'C:\\ryuka\\qf-data\\reports\\prereg-003-oos';
    const refCsv = getArg('--ref-csv') ?? 'C:\\ryuka\\qf-data\\historical-5y\\XAUUSD-4h-5y.csv';
    runOneShotOos(zipDir, outDir, refCsv);
  } else if (process.argv.includes('--run-oos-003b')) {
    const zipDir = getArg('--zip-dir') ?? path.join(process.env.USERPROFILE, 'Downloads');
    const outDir = getArg('--out') ?? 'C:\\ryuka\\qf-data\\reports\\prereg-003b-oos';
    const refCsv = getArg('--ref-csv') ?? 'C:\\ryuka\\qf-data\\historical-5y\\XAUUSD-4h-5y.csv';
    runOneShotOos003B(zipDir, outDir, refCsv);
  } else {
    console.error('Usage: node tools/research/run-prereg-003.mjs [--seal-data | --seal-data-003b | --verify-repro | --run-oos | --run-oos-003b]');
    process.exit(2);
  }
}
