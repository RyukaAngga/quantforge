#!/usr/bin/env node
/**
 * QuantForge — Fast Higher-Timeframe (1h & 4h) Exploratory DEV Discovery Suite
 *
 * Strictly exploratory screening on DEV partition ONLY (2024-11-01 to 2026-07-31 exclusive):
 *  - Asserts BOTH holdout_lock.json & holdout_lock_002.json remain LOCKED (unlock_count = 0).
 *  - Causally aggregates 917,280 1m DEV bars into exact 1h (~15,288 bars) & 4h (~3,822 bars)
 *    with full taker-buy order-flow volume preservation.
 *  - Evaluates BOTH:
 *      (A) All built-in causal institutional strategies (@quantforge/strategy-lab)
 *      (B) System 2 Local ML Expanding Walk-Forward (23-feature candle-flow-v1.0.0)
 *    under realistic 12 bps (1.0x) and 18 bps (1.5x) round-trip costs, 5-day UTC block
 *    bootstrap 95% CI, Section 3.5 breakeven diagnostics, and honest N_trials Deflated Sharpe Ratio.
 *  - Zero raw BTC price levels written to output. Output stored outside repo.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import {
  ExchangeKlineCsvAdapter,
  readHoldoutLock,
  assertDualHoldoutLocksClean,
} from '../../services/market-data/dist/index.js';
import { FeatureEngine } from '../../services/feature-engine/dist/index.js';
import {
  StatisticalEngine,
  StatisticalEngineConfig,
  EveryBarCandidateBuilder,
  CANDLE_FLOW_V1,
  computeExecutableNetReturn,
  computeUtcBlockBootstrap,
  computeDirectionalBreakevenDiagnostics,
  selectCausalTrades,
} from '../../services/statistical-engine/dist/index.js';
import {
  TechnicalIndicatorEngine,
  createDefaultInstitutionalStrategySuite,
  evaluateDeflatedSharpe,
} from '../../services/strategy-lab/dist/index.js';
import { validateIntakePaths, assertNoForbiddenPriceKeys } from './dataset-intake.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const HOUR_US = 3_600_000_000;
const FOUR_HOUR_US = 14_400_000_000;

function aggregateCandlesCausally(candles1m, intervalStr, intervalUs) {
  const out = [];
  let bucketStart = -1;
  let open = 0;
  let high = -Infinity;
  let low = Infinity;
  let close = 0;
  let vol = 0;
  let qVol = 0;
  let trades = 0;
  let tbBase = 0;
  let tbQuote = 0;
  let countInBucket = 0;
  let lastEnd = 0;
  let lastCandle = null;

  const flush = () => {
    if (countInBucket === 0 || !lastCandle) return;
    const endUs = bucketStart + intervalUs;
    out.push({
      event_id: `agg_${intervalStr}_${bucketStart}`,
      provider: lastCandle.provider,
      instrument: lastCandle.instrument,
      event_type: 'CANDLE',
      interval: intervalStr,
      start_time: bucketStart,
      end_time: endUs,
      open: open.toFixed(2),
      high: high.toFixed(2),
      low: low.toFixed(2),
      close: close.toFixed(2),
      volume: vol.toFixed(8),
      quote_volume: qVol.toFixed(8),
      trade_count: trades,
      taker_buy_base_volume: tbBase.toFixed(8),
      taker_buy_quote_volume: tbQuote.toFixed(8),
      is_closed: true,
      is_synthetic: false,
      timestamps: {
        event_time: endUs,
        receive_time: lastCandle.timestamps.receive_time,
        process_time: lastCandle.timestamps.process_time,
      },
    });
  };

  for (let i = 0; i < candles1m.length; i++) {
    const c = candles1m[i];
    const bStart = Math.floor(c.start_time / intervalUs) * intervalUs;
    const o = Number.parseFloat(c.open);
    const h = Number.parseFloat(c.high);
    const l = Number.parseFloat(c.low);
    const cl = Number.parseFloat(c.close);
    const v = Number.parseFloat(c.volume);
    const qv = Number.parseFloat(c.quote_volume ?? '0');
    const tb = Number.parseFloat(c.taker_buy_base_volume ?? '0');
    const tbq = Number.parseFloat(c.taker_buy_quote_volume ?? '0');

    if (bStart !== bucketStart) {
      flush();
      bucketStart = bStart;
      open = o;
      high = h;
      low = l;
      close = cl;
      vol = v;
      qVol = qv;
      trades = c.trade_count ?? 0;
      tbBase = tb;
      tbQuote = tbq;
      countInBucket = 1;
      lastEnd = c.end_time;
      lastCandle = c;
    } else {
      if (h > high) high = h;
      if (l < low) low = l;
      close = cl;
      vol += v;
      qVol += qv;
      trades += c.trade_count ?? 0;
      tbBase += tb;
      tbQuote += tbq;
      countInBucket++;
      lastEnd = c.end_time;
      lastCandle = c;
    }
  }
  flush();
  return out;
}

function summarizeTradeSeries({
  id,
  category,
  timeframe,
  horizonBars,
  trades,
  oosStartUs,
  oosEndUs,
  periodsPerYear,
}) {
  const n = trades.length;
  if (n < 10) {
    return {
      id,
      category,
      timeframe,
      horizon_bars: horizonBars,
      trade_count: n,
      mean_net_return_pct: 0,
      ci95_low_pct: 0,
      ci95_high_pct: 0,
      cost_1_5x_pct: 0,
      win_rate_pct: 0,
      mean_gross_return_pct: 0,
      mean_abs_move_bps: 0,
      directional_accuracy_pct: 0,
      breakeven_accuracy_pct: null,
      accuracy_gap_pp: null,
      sharpe_per_trade: 0,
      annualized_sharpe: 0,
      raw_returns: [],
    };
  }

  const boot = computeUtcBlockBootstrap({
    trades: trades.map((t) => ({ timestamp_us: t.timestamp_us, net_return: t.net_return })),
    oosStartUs,
    oosEndUs,
    blockDays: 5,
    replicates: 2_000,
    seed: 42,
  });

  const gross = trades.map((t) => t.gross_return);
  const diag = computeDirectionalBreakevenDiagnostics(gross, 12);
  let sum15 = 0;
  let wins = 0;
  const rets = new Array(n);
  for (let i = 0; i < n; i++) {
    const r = trades[i].net_return;
    rets[i] = r;
    if (r > 0) wins++;
    sum15 += trades[i].net_return_1_5x;
  }
  const mean = boot.point_estimate;
  let varSum = 0;
  for (let i = 0; i < n; i++) {
    const d = rets[i] - mean;
    varSum += d * d;
  }
  const std = n > 1 ? Math.sqrt(varSum / (n - 1)) : 0;
  const sharpePerTrade = std > 1e-12 ? mean / std : 0;
  const spanYears = Math.max(0.1, (oosEndUs - oosStartUs) / (365.25 * 86_400_000_000));
  const tradesPerYear = Math.min(periodsPerYear, n / spanYears);
  const annualizedSharpe = sharpePerTrade * Math.sqrt(tradesPerYear);

  return {
    id,
    category,
    timeframe,
    horizon_bars: horizonBars,
    trade_count: n,
    mean_net_return_pct: mean * 100,
    ci95_low_pct: boot.ci_lower_95 * 100,
    ci95_high_pct: boot.ci_upper_95 * 100,
    cost_1_5x_pct: (sum15 / n) * 100,
    win_rate_pct: (wins / n) * 100,
    mean_gross_return_pct: diag.mean_gross_return_pct,
    mean_abs_move_bps: diag.mean_abs_move_bps,
    directional_accuracy_pct: diag.directional_accuracy_pct,
    breakeven_accuracy_pct: diag.breakeven_accuracy_pct,
    accuracy_gap_pp: diag.accuracy_gap_vs_breakeven_pp,
    sharpe_per_trade: sharpePerTrade,
    annualized_sharpe: annualizedSharpe,
    raw_returns: rets,
  };
}

function evaluateStrategiesOnTimeframe({ candles, timeframe, horizons, costBase, cost15, periodsPerYear }) {
  const indEngine = new TechnicalIndicatorEngine();
  const snapshots = indEngine.computeBatch(candles);
  const suite = createDefaultInstitutionalStrategySuite();
  const oosStartUs = candles[Math.min(200, candles.length - 1)].timestamps.event_time;
  const oosEndUs = candles[candles.length - 1].timestamps.event_time;

  const rows = [];
  for (const strat of suite) {
    // Pre-evaluate causal decisions once across all bars
    const decisions = new Array(candles.length);
    for (let i = 0; i < candles.length; i++) {
      decisions[i] = strat.evaluate({
        candle: candles[i],
        candle_index: i,
        indicators: snapshots[i],
        prev_indicators: i > 0 ? snapshots[i - 1] : null,
        prev_candle: i > 0 ? candles[i - 1] : null,
      });
    }

    for (const H of horizons) {
      const trades = [];
      let nextFreeIdx = 200; // warmup safety
      for (let i = 200; i + 1 + H < candles.length; i++) {
        if (i < nextFreeIdx) continue;
        const dec = decisions[i];
        const dir =
          dec.action === 'LONG_HYPOTHESIS'
            ? 'LONG'
            : dec.action === 'SHORT_HYPOTHESIS'
              ? 'SHORT'
              : null;
        if (!dir) continue;

        const entryP = Number.parseFloat(candles[i + 1].open);
        const exitP = Number.parseFloat(candles[i + 1 + H].open);
        if (!Number.isFinite(entryP) || !Number.isFinite(exitP) || entryP <= 0 || exitP <= 0) continue;

        const r1 = computeExecutableNetReturn(dir, entryP, exitP, costBase);
        const r15 = computeExecutableNetReturn(dir, entryP, exitP, cost15);
        const gross = dir === 'LONG' ? exitP / entryP - 1 : 1 - exitP / entryP;
        trades.push({
          timestamp_us: candles[i].timestamps.event_time,
          net_return: r1.net_return_exact,
          net_return_1_5x: r15.net_return_exact,
          gross_return: gross,
        });
        nextFreeIdx = i + 1 + H; // strictly non-overlapping 1-position execution
      }

      rows.push(
        summarizeTradeSeries({
          id: `${strat.metadata.strategy_id}@${timeframe}_H${H}`,
          category: 'STRATEGY_LAB',
          timeframe,
          horizonBars: H,
          trades,
          oosStartUs,
          oosEndUs,
          periodsPerYear,
        }),
      );
    }
  }
  return rows;
}

function evaluateMlWalkForwardOnTimeframe({
  candles,
  timeframe,
  intervalUs,
  horizons,
  minTrainBars,
  valWindowBars,
  costBase,
  cost15,
  periodsPerYear,
}) {
  const fe = new FeatureEngine();
  const { featureVectors } = fe.generateFeatureVectors(candles);
  const snapMap = new Map();
  for (let i = 0; i < featureVectors.length; i++) {
    snapMap.set(featureVectors[i].timestamp_us, featureVectors[i]);
  }

  const maxH = Math.max(...horizons);
  const seConfig = new StatisticalEngineConfig({
    interval_us: intervalUs,
    supported_horizons: horizons,
  });
  const se = new StatisticalEngine(seConfig);
  const ebBuilder = new EveryBarCandidateBuilder();
  const wfCfg = {
    min_train_candles: minTrainBars,
    val_window_candles: valWindowBars,
    max_horizon: maxH,
    min_train_samples: 120,
    label_mode: seConfig.label_mode,
  };

  const firstValIdx = minTrainBars + maxH + 1;
  const oosStartUs = candles[Math.min(firstValIdx, candles.length - 1)].timestamps.event_time;
  const oosEndUs = candles[candles.length - 1].timestamps.event_time;
  const rows = [];

  for (const H of horizons) {
    const stride = Math.max(1, Math.floor(H / 2));
    const cands = ebBuilder.buildCandidatesWithStride(candles, { stride });
    const samples = se.generateDatasetFromCandidates(cands, candles, snapMap, [H], {
      feature_set_version: CANDLE_FLOW_V1,
    });

    const wfLong = se.runExpandingWalkForward({
      samples,
      candles,
      direction: 'LONG',
      horizon: H,
      dataset_identity: `dev_explore_${timeframe}_H${H}`,
      feature_set_version: CANDLE_FLOW_V1,
      walkForwardConfig: wfCfg,
    });
    const wfShort = se.runExpandingWalkForward({
      samples,
      candles,
      direction: 'SHORT',
      horizon: H,
      dataset_identity: `dev_explore_${timeframe}_H${H}`,
      feature_set_version: CANDLE_FLOW_V1,
      walkForwardConfig: wfCfg,
    });

    const metaMap = new Map();
    const entryExitById = new Map();
    for (const s of samples) {
      if (s.horizon !== H) continue;
      const ci = s.candidate_candle_index;
      let netRet = null;
      if (ci + 1 + H < candles.length) {
        const entryP = Number.parseFloat(candles[ci + 1].open);
        const exitP = Number.parseFloat(candles[ci + 1 + H].open);
        if (Number.isFinite(entryP) && Number.isFinite(exitP) && entryP > 0 && exitP > 0) {
          netRet = computeExecutableNetReturn(s.direction, entryP, exitP, costBase).net_return_exact;
          entryExitById.set(s.candidate_id, { entryP, exitP });
        }
      }
      metaMap.set(s.candidate_id, {
        match_id: s.match_id,
        candle_index: ci,
        net_return: netRet,
      });
    }

    const longThresholds = new Map();
    for (const f of wfLong.folds) {
      if (f.status === 'EVALUATED' && typeof f.train_p_meta_q90 === 'number') {
        longThresholds.set(f.fold_index, f.train_p_meta_q90);
      }
    }
    const shortThresholds = new Map();
    for (const f of wfShort.folds) {
      if (f.status === 'EVALUATED' && typeof f.train_p_meta_q90 === 'number') {
        shortThresholds.set(f.fold_index, f.train_p_meta_q90);
      }
    }

    const sel = selectCausalTrades({
      horizon: H,
      quantile: 0.9,
      minTradesPerFoldForConsistency: 5,
      foldThresholds: { LONG: longThresholds, SHORT: shortThresholds },
      longPredictions: wfLong.logistic_predictions,
      shortPredictions: wfShort.logistic_predictions,
      candidateMeta: metaMap,
    });

    const trades = sel.selected_trades.map((t) => {
      const px = entryExitById.get(t.candidate_id);
      const r15 = px
        ? computeExecutableNetReturn(t.direction, px.entryP, px.exitP, cost15).net_return_exact
        : t.net_return - 0.0006;
      const gross = px
        ? t.direction === 'LONG'
          ? px.exitP / px.entryP - 1
          : 1 - px.exitP / px.entryP
        : t.net_return + 0.0012;
      return {
        timestamp_us: t.timestamp_us,
        net_return: t.net_return,
        net_return_1_5x: r15,
        gross_return: gross,
      };
    });

    rows.push(
      summarizeTradeSeries({
        id: `ML_23feat_EveryBar@${timeframe}_H${H}`,
        category: 'SYSTEM2_ML_23FEAT',
        timeframe,
        horizonBars: H,
        trades,
        oosStartUs,
        oosEndUs,
        periodsPerYear,
      }),
    );
  }
  return rows;
}

async function main() {
  const t0 = performance.now();
  const devDir = 'C:\\ryuka\\binance\\dev-csv';
  const outDir = 'C:\\ryuka\\qf-data\\reports\\explore-higher-tf-dev';
  const { resolvedDir, resolvedOut } = validateIntakePaths({
    dir: devDir,
    out: outDir,
    repoRoot: REPO_ROOT,
  });

  // Enforce BOTH hold-out seals stay 100% LOCKED!
  const lock1 = await readHoldoutLock(path.join(REPO_ROOT, 'research/preregistration/holdout_lock.json'));
  const lock2 = await readHoldoutLock(path.join(REPO_ROOT, 'research/preregistration/holdout_lock_002.json'));
  assertDualHoldoutLocksClean([lock1, lock2]);

  console.error('[EXPLORE-HTF] Dual hold-out locks verified LOCKED (unlock_count=0). Loading DEV 1m CSVs...');
  const adapter = new ExchangeKlineCsvAdapter({
    instrument: 'BTC/USDT',
    interval: '1m',
    holdoutLockPath: path.join(REPO_ROOT, 'research/preregistration/holdout_lock_002.json'),
    includeTakerBuyVolume: true,
  });
  const loaded = await adapter.loadDirectory(resolvedDir);
  const analysis1m = loaded.candles.filter((c) => c.start_time < lock2.dev_end_time_us_exclusive);
  loaded.candles.length = 0;

  console.error(
    `[EXPLORE-HTF +${((performance.now() - t0) / 1000).toFixed(1)}s] Aggregating ${analysis1m.length} 1m bars -> 1h & 4h...`,
  );
  const candles1h = aggregateCandlesCausally(analysis1m, '1h', HOUR_US);
  const candles4h = aggregateCandlesCausally(analysis1m, '4h', FOUR_HOUR_US);
  analysis1m.length = 0;
  if (typeof globalThis.gc === 'function') globalThis.gc();

  console.error(
    `[EXPLORE-HTF +${((performance.now() - t0) / 1000).toFixed(1)}s] Ready: 1h=${candles1h.length} bars, 4h=${candles4h.length} bars. Running Strategy Lab + System 2 ML...`,
  );

  const seCfg = new StatisticalEngineConfig();
  const costBase = seCfg.cost;
  const cost15 = {
    ...seCfg.cost,
    fee_bps: seCfg.cost.fee_bps * 1.5,
    fixed_slippage_bps: seCfg.cost.fixed_slippage_bps * 1.5,
    latency_slippage_bps: seCfg.cost.latency_slippage_bps * 1.5,
  };

  const allRaw = [
    ...evaluateStrategiesOnTimeframe({
      candles: candles1h,
      timeframe: '1h',
      horizons: [6, 12, 24],
      costBase,
      cost15,
      periodsPerYear: 8760,
    }),
    ...evaluateStrategiesOnTimeframe({
      candles: candles4h,
      timeframe: '4h',
      horizons: [3, 6, 12],
      costBase,
      cost15,
      periodsPerYear: 2190,
    }),
    ...evaluateMlWalkForwardOnTimeframe({
      candles: candles1h,
      timeframe: '1h',
      intervalUs: HOUR_US,
      horizons: [6, 12, 24],
      minTrainBars: 2160,
      valWindowBars: 360,
      costBase,
      cost15,
      periodsPerYear: 8760,
    }),
    ...evaluateMlWalkForwardOnTimeframe({
      candles: candles4h,
      timeframe: '4h',
      intervalUs: FOUR_HOUR_US,
      horizons: [3, 6, 12],
      minTrainBars: 540,
      valWindowBars: 90,
      costBase,
      cost15,
      periodsPerYear: 2190,
    }),
  ];

  // Honest N_trials multiple-testing penalty across ALL evaluated configs!
  const nTrials = allRaw.length;
  const sharpeList = allRaw.map((r) => r.sharpe_per_trade);
  const meanSr = sharpeList.reduce((a, b) => a + b, 0) / Math.max(1, nTrials);
  const varSr =
    sharpeList.reduce((a, s) => a + (s - meanSr) ** 2, 0) / Math.max(1, nTrials - 1);

  const scored = allRaw
    .map((r) => {
      const dsr =
        r.raw_returns.length >= 10
          ? evaluateDeflatedSharpe({
              trade_returns: r.raw_returns,
              n_trials: nTrials,
              trial_sharpe_variance: Math.max(varSr, 1e-6),
            })
          : null;
      const dsrProb = dsr?.deflated_sharpe_ratio ?? 0;
      const { raw_returns: _drop, ...clean } = r;
      const passesScreening =
        clean.trade_count >= 50 &&
        clean.mean_net_return_pct > 0 &&
        clean.ci95_low_pct > 0 &&
        clean.cost_1_5x_pct > 0 &&
        dsrProb >= 0.95;
      return {
        ...clean,
        dsr_prob: dsrProb,
        passes_strict_screening: passesScreening,
      };
    })
    .sort((a, b) => b.mean_net_return_pct - a.mean_net_return_pct);

  const elapsedSec = (performance.now() - t0) / 1000;
  const payload = {
    study_type: 'EXPLORATORY_HIGHER_TF_DEV_SCREENING',
    confirmatory_claim: false,
    holdout_lock_1: lock1.status,
    holdout_lock_2: lock2.status,
    dataset_identity_raw: loaded.manifest.dataset_identity_raw,
    bars_1h: candles1h.length,
    bars_4h: candles4h.length,
    total_trials_evaluated: nTrials,
    candidates_passing_strict_screening: scored.filter((s) => s.passes_strict_screening).length,
    elapsed_sec: Number(elapsedSec.toFixed(2)),
    top_15: scored.slice(0, 15),
    bottom_5: scored.slice(-5),
    all_results: scored,
  };

  assertNoForbiddenPriceKeys(payload);
  fs.mkdirSync(resolvedOut, { recursive: true });
  fs.writeFileSync(
    path.join(resolvedOut, 'higher-tf-dev-report.json'),
    JSON.stringify(payload, null, 2) + '\n',
    'utf8',
  );

  const md = [
    '# QuantForge — Fast Higher-Timeframe (1h & 4h) DEV Exploratory Screening',
    '',
    `- **Waktu Eksekusi:** **${elapsedSec.toFixed(1)} detik** (vs ~5.150 detik pada 1m)`,
    `- **Data DEV:** 1h = ${candles1h.length.toLocaleString('en-US')} bar · 4h = ${candles4h.length.toLocaleString('en-US')} bar (embargo 31 Jul 2026 dikecualikan)`,
    `- **Hold-out Seals:** \`${lock1.status}\` / \`${lock2.status}\` (tidak disentuh)`,
    `- **Total Kandidat Diuji (\`N_trials\`):** ${nTrials} (penalti DSR jujur penuh)`,
    `- **Lolos Screening Ketat (Net > 0, CI95 Lo > 0, 1.5x > 0, DSR >= 0.95, n >= 50):** **${payload.candidates_passing_strict_screening}**`,
    '',
    '## Top 15 Kandidat (Urut Mean Net Return 1,0x Biaya)',
    '',
    '| # | Kandidat | Tipe | n | Net 1,0x | CI 95% Blok 5-Hari | Net 1,5x | Gerak `m` | Akurasi vs Impas | DSR Prob | Lolos? |',
    '| ---: | :--- | :--- | ---: | ---: | :--- | ---: | ---: | :--- | ---: | :--- |',
    ...scored.slice(0, 15).map((r, idx) => {
      const f = (v, d = 3) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
      const impas =
        r.breakeven_accuracy_pct !== null
          ? `${r.directional_accuracy_pct.toFixed(1)}% vs ${r.breakeven_accuracy_pct.toFixed(1)}%`
          : '—';
      return `| ${idx + 1} | \`${r.id}\` | ${r.category} | ${r.trade_count} | ${f(r.mean_net_return_pct)} | [${f(r.ci95_low_pct)}, ${f(r.ci95_high_pct)}] | ${f(r.cost_1_5x_pct)} | ${r.mean_abs_move_bps.toFixed(0)} bps | ${impas} | ${(r.dsr_prob * 100).toFixed(1)}% | ${r.passes_strict_screening ? '**YA**' : 'Tidak'} |`;
    }),
    '',
  ].join('\n');

  fs.writeFileSync(path.join(resolvedOut, 'higher-tf-dev-report.md'), md, 'utf8');
  console.log(md);
}

main().catch((err) => {
  console.error('[EXPLORE-HTF] ERROR:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
