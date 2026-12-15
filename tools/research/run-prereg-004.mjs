#!/usr/bin/env node
/**
 * QuantForge — PREREG-004 Official Runner & Governance Enforcer
 *
 * Out-of-time confirmation study for Uncapped Chandelier Trailing CTA (55-bar breakout,
 * 2.0 ATR initial stop, 3.0 ATR Chandelier trailing) + Volatility-Parity Risk Weighting
 * on BTC/USDT, ETH/USDT, BNB/USDT (2017-11-01 to 2021-12-15).
 *
 * Modes:
 *  --verify-repro   Verifies exact reproduction on 2021-2026 selection baseline (n=795, +0.389%).
 *  --seal-data      Downloads 2017-11-01..2021-12-15 4h klines from Binance public endpoint
 *                   outside repo WITHOUT printing prices, hashes SHA-256 -> prereg-004-data-lock.json.
 *  --run-oos        Runs strict one-shot confirmatory PREREG-004 study on locked 2017-2021 data.
 */

import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as https from 'node:https';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');

const imp = (rel) => import(pathToFileURL(path.join(REPO_ROOT, rel)).href);
const {
  computeExecutableNetReturn,
  computeUtcBlockBootstrap,
} = await imp('services/statistical-engine/dist/index.js');
const {
  MARKET_EXECUTION_PRESETS,
  evaluateDeflatedSharpe,
} = await imp('services/strategy-lab/dist/index.js');

const PREREG_DOC_PATH = path.join(REPO_ROOT, 'research/preregistration/PREREG-004.md');
const DATA_LOCK_PATH = path.join(REPO_ROOT, 'research/preregistration/prereg-004-data-lock.json');
const PREREG_004B_DOC_PATH = path.join(REPO_ROOT, 'research/preregistration/PREREG-004B.md');
const DATA_LOCK_004B_PATH = path.join(REPO_ROOT, 'research/preregistration/prereg-004b-data-lock.json');

const OOS_START_MS = Date.UTC(2017, 10, 1, 0, 0, 0); // 2017-11-01T00:00:00Z
const OOS_END_MS = Date.UTC(2021, 11, 15, 23, 59, 59); // 2021-12-15T23:59:59Z (pre-selection!)
const OOS_SYMBOLS = [
  { symbol: 'BTC/USDT', filePrefix: 'BTCUSDT' },
  { symbol: 'ETH/USDT', filePrefix: 'ETHUSDT' },
  { symbol: 'BNB/USDT', filePrefix: 'BNBUSDT' },
];
const OOS_004B_START_MS = Date.UTC(2019, 1, 1, 0, 0, 0); // 2019-02-01T00:00:00Z
const OOS_004B_END_MS = Date.UTC(2026, 11, 15, 23, 59, 59); // 2026-12-15T23:59:59Z
const OOS_004B_SYMBOLS = [
  { symbol: 'LTC/USDT', filePrefix: 'LTCUSDT' },
  { symbol: 'XRP/USDT', filePrefix: 'XRPUSDT' },
  { symbol: 'ADA/USDT', filePrefix: 'ADAUSDT' },
  { symbol: 'LINK/USDT', filePrefix: 'LINKUSDT' },
];
const MS_4H = 14_400_000;
const MS_1D = 86_400_000;

export function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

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

export function makeCryptoCost(mult = 1.0) {
  const opt = MARKET_EXECUTION_PRESETS.CRYPTO_SPOT.options;
  return {
    fee_bps: (opt.taker_fee_bps ?? 5.0) * mult,
    fixed_slippage_bps: (opt.fixed_slippage_bps ?? 1.0) * mult,
    latency_slippage_bps: 0,
    slippage_model: 'FIXED_BPS',
  };
}

export function computeAtrSeries(bars, period = 14) {
  const atr = new Array(bars.length).fill(null);
  let sum = 0;
  let cur = null;
  for (let i = 1; i < bars.length; i++) {
    const tr = Math.max(
      bars[i].h - bars[i].l,
      Math.abs(bars[i].h - bars[i - 1].c),
      Math.abs(bars[i].l - bars[i - 1].c),
    );
    if (i <= period) {
      sum += tr;
      if (i === period) {
        cur = sum / period;
        atr[i] = cur;
      }
    } else {
      cur = (cur * (period - 1) + tr) / period;
      atr[i] = cur;
    }
  }
  return atr;
}

export function computeRiskWeight(entryP, initStopP) {
  const stopPct = Math.abs(entryP - initStopP) / entryP;
  return stopPct > 0.002 ? Math.min(2.0, 0.02 / stopPct) : 1.0;
}

/**
 * Uncapped Trailing CTA (Chandelier ATR OR Donchian Exit Channel) + Vol-Parity Weighting.
 */
export function runChandelierCtaAsset({
  asset,
  bars,
  entryLen = 55,
  exitLen = null,
  atrStopMult = 2.0,
  chandelierMult = 3.0,
  shortBorrowBpsPerDay = 3.0,
}) {
  const atr = computeAtrSeries(bars, 14);
  const c10 = makeCryptoCost(1.0);
  const c15 = makeCryptoCost(1.5);
  const c20 = makeCryptoCost(2.0);
  const trades = [];

  let pos = null;
  for (let i = Math.max(entryLen, exitLen ?? 0, 20); i + 1 < bars.length; i++) {
    const b = bars[i];
    if (pos) {
      let exitNow = false;
      let exitP = bars[i + 1].o;
      if (pos.dir === 'LONG') {
        if (b.o <= pos.stopP) {
          exitNow = true;
          exitP = b.o;
        } else if (b.l <= pos.stopP) {
          exitNow = true;
          exitP = pos.stopP;
        } else {
          if (b.h > pos.peak) pos.peak = b.h;
          if (chandelierMult && atr[i]) {
            pos.stopP = Math.max(pos.stopP, pos.peak - chandelierMult * atr[i]);
          }
          if (exitLen) {
            let minExit = Infinity;
            for (let k = i - exitLen; k < i; k++) if (bars[k].l < minExit) minExit = bars[k].l;
            if (b.c < minExit) {
              exitNow = true;
              exitP = bars[i + 1].o;
            }
          }
        }
      } else {
        if (b.o >= pos.stopP) {
          exitNow = true;
          exitP = b.o;
        } else if (b.h >= pos.stopP) {
          exitNow = true;
          exitP = pos.stopP;
        } else {
          if (b.l < pos.peak) pos.peak = b.l;
          if (chandelierMult && atr[i]) {
            pos.stopP = Math.min(pos.stopP, pos.peak + chandelierMult * atr[i]);
          }
          if (exitLen) {
            let maxExit = -Infinity;
            for (let k = i - exitLen; k < i; k++) if (bars[k].h > maxExit) maxExit = bars[k].h;
            if (b.c > maxExit) {
              exitNow = true;
              exitP = bars[i + 1].o;
            }
          }
        }
      }

      if (exitNow && exitP > 0) {
        const entryUs = bars[pos.entryIdx].tMs * 1000;
        const exitUs = bars[i + 1].tMs * 1000;
        const holdDays = Math.max(0, (bars[i + 1].tMs - bars[pos.entryIdx].tMs) / 86_400_000);
        const borrowDec = pos.dir === 'SHORT' ? (holdDays * shortBorrowBpsPerDay) / 10_000 : 0;

        const net10 = computeExecutableNetReturn(pos.dir, pos.entryP, exitP, c10).net_return_exact;
        const net15 = computeExecutableNetReturn(pos.dir, pos.entryP, exitP, c15).net_return_exact;
        const net20 = computeExecutableNetReturn(pos.dir, pos.entryP, exitP, c20).net_return_exact;
        const net10WithBorrow = net10 - borrowDec;
        const riskWeight = computeRiskWeight(pos.entryP, pos.initStopP);

        trades.push({
          asset,
          year: new Date(bars[pos.entryIdx].tMs).getUTCFullYear(),
          dir: pos.dir,
          entryP: pos.entryP,
          exitP,
          entryUs,
          exitUs,
          holdDays,
          riskWeight,
          net10,
          net15,
          net20,
          net10WithBorrow,
          net10Vol: net10 * riskWeight,
          net15Vol: net15 * riskWeight,
          net20Vol: net20 * riskWeight,
          net10VolWithBorrow: net10WithBorrow * riskWeight,
        });
        pos = null;
      }
      continue;
    }

    if (!atr[i] || !(atr[i] > 0)) continue;
    let hiN = -Infinity;
    let loN = Infinity;
    for (let k = i - entryLen; k < i; k++) {
      if (bars[k].h > hiN) hiN = bars[k].h;
      if (bars[k].l < loN) loN = bars[k].l;
    }
    const nextOpen = bars[i + 1].o;
    if (!(nextOpen > 0)) continue;
    if (b.c > hiN) {
      const sp = nextOpen - atrStopMult * atr[i];
      pos = { dir: 'LONG', entryIdx: i + 1, entryP: nextOpen, stopP: sp, initStopP: sp, peak: nextOpen };
    } else if (b.c < loN) {
      const sp = nextOpen + atrStopMult * atr[i];
      pos = { dir: 'SHORT', entryIdx: i + 1, entryP: nextOpen, stopP: sp, initStopP: sp, peak: nextOpen };
    }
  }
  return trades;
}

export function evaluatePrereg004Verdict({
  isValid,
  tradeCount,
  minTrades = 100,
  meanVol10,
  ci95LowVol10,
  meanVol15,
  placeboPct,
}) {
  if (!isValid) return 'INVALID';
  if (tradeCount < minTrades) return 'INCONCLUSIVE-N';
  if (meanVol10 > 0 && ci95LowVol10 > 0 && meanVol15 > 0 && placeboPct >= 95) {
    return 'CONFIRMED';
  }
  if (meanVol10 <= 0) return 'NOT CONFIRMED';
  return 'INCONCLUSIVE-POSITIVE';
}

export function runVolParityPlacebo(trades, seeds = 500) {
  const n = trades.length;
  if (n === 0) return { seeds, percentile: 0, mean_placebo_vol_pct: 0, actual_vol_pct: 0, long_ratio_pct: 0 };
  const c10 = makeCryptoCost(1.0);
  const actualVol = (trades.reduce((a, t) => a + t.net10Vol, 0) / n) * 100;
  const longRatio = trades.filter((t) => t.dir === 'LONG').length / n;
  let beat = 0;
  let sumPl = 0;
  for (let s = 1; s <= seeds; s++) {
    const rng = mulberry32(s);
    let sum = 0;
    for (let k = 0; k < n; k++) {
      const t = trades[k];
      const dir = rng() < longRatio ? 'LONG' : 'SHORT';
      const net = computeExecutableNetReturn(dir, t.entryP, t.exitP, c10).net_return_exact;
      sum += net * t.riskWeight;
    }
    const pm = (sum / n) * 100;
    sumPl += pm;
    if (actualVol > pm) beat++;
  }
  return {
    seeds,
    long_ratio_pct: Number((longRatio * 100).toFixed(2)),
    actual_vol_pct: Number(actualVol.toFixed(4)),
    mean_placebo_vol_pct: Number((sumPl / seeds).toFixed(4)),
    percentile: Number(((beat / seeds) * 100).toFixed(2)),
  };
}

export function loadBinanceCsvBars(filePath) {
  return fs
    .readFileSync(filePath, 'utf8')
    .trim()
    .split('\n')
    .map((line) => {
      const p = line.split(',');
      return {
        tMs: Number.parseInt(p[0], 10),
        o: Number.parseFloat(p[1]),
        h: Number.parseFloat(p[2]),
        l: Number.parseFloat(p[3]),
        c: Number.parseFloat(p[4]),
        v: Number.parseFloat(p[5]),
      };
    });
}

export function auditBinance4hQuality(bars, maxGapLimitHours = 24) {
  let duplicates = 0;
  let nonMonotonic = 0;
  let invalidOhlc = 0;
  let maxGapHours = 0;
  const seen = new Set();
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (seen.has(b.tMs)) duplicates++;
    seen.add(b.tMs);
    if (i > 0) {
      if (b.tMs <= bars[i - 1].tMs) nonMonotonic++;
      const gh = (b.tMs - bars[i - 1].tMs) / 3_600_000;
      if (gh > maxGapHours) maxGapHours = gh;
    }
    if (
      !(b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0) ||
      !(b.v >= 0) ||
      b.h < Math.max(b.o, b.c) - 1e-9 ||
      b.l > Math.min(b.o, b.c) + 1e-9
    ) {
      invalidOhlc++;
    }
  }
  const passed =
    duplicates === 0 && nonMonotonic === 0 && invalidOhlc === 0 && maxGapHours <= maxGapLimitHours && bars.length > 0;
  return {
    bars_4h: bars.length,
    duplicates,
    non_monotonic: nonMonotonic,
    invalid_ohlc: invalidOhlc,
    max_gap_hours: Number(maxGapHours.toFixed(2)),
    passed,
  };
}

function summarizeGroup(trades, { replicates = 10_000, seed = 42 } = {}) {
  const n = trades.length;
  if (n === 0) {
    return {
      n: 0,
      win_rate_pct: 0,
      profit_factor_vol: 0,
      mean_equal_1_0x_pct: 0,
      mean_vol_1_0x_pct: 0,
      mean_vol_1_5x_pct: 0,
      mean_vol_2_0x_pct: 0,
      mean_vol_borrow_pct: 0,
      ci95_vol_low_pct: 0,
      ci95_vol_high_pct: 0,
    };
  }
  const sorted = [...trades].sort((a, b) => a.entryUs - b.entryUs);
  const boot = computeUtcBlockBootstrap({
    trades: sorted.map((t) => ({ timestamp_us: t.entryUs, net_return: t.net10Vol })),
    oosStartUs: sorted[0].entryUs,
    oosEndUs: sorted[sorted.length - 1].entryUs,
    blockDays: 5,
    replicates,
    seed,
  });
  const mEq = (sorted.reduce((a, t) => a + t.net10, 0) / n) * 100;
  const mV10 = (sorted.reduce((a, t) => a + t.net10Vol, 0) / n) * 100;
  const mV15 = (sorted.reduce((a, t) => a + t.net15Vol, 0) / n) * 100;
  const mV20 = (sorted.reduce((a, t) => a + t.net20Vol, 0) / n) * 100;
  const mVB = (sorted.reduce((a, t) => a + t.net10VolWithBorrow, 0) / n) * 100;
  const wr = (sorted.filter((t) => t.net10Vol > 0).length / n) * 100;
  const gp = sorted.filter((t) => t.net10Vol > 0).reduce((a, t) => a + t.net10Vol, 0);
  const gl = Math.abs(sorted.filter((t) => t.net10Vol < 0).reduce((a, t) => a + t.net10Vol, 0));
  const pf = gl > 0 ? Number((gp / gl).toFixed(3)) : null;

  return {
    n,
    win_rate_pct: Number(wr.toFixed(2)),
    profit_factor_vol: pf,
    mean_equal_1_0x_pct: Number(mEq.toFixed(4)),
    mean_vol_1_0x_pct: Number(mV10.toFixed(4)),
    mean_vol_1_5x_pct: Number(mV15.toFixed(4)),
    mean_vol_2_0x_pct: Number(mV20.toFixed(4)),
    mean_vol_borrow_pct: Number(mVB.toFixed(4)),
    ci95_vol_low_pct: Number((boot.ci_lower_95 * 100).toFixed(4)),
    ci95_vol_high_pct: Number((boot.ci_upper_95 * 100).toFixed(4)),
  };
}

function aggTo1d(bars4h) {
  const m = new Map();
  for (let i = 0; i < bars4h.length; i++) {
    const b = bars4h[i];
    const k = Math.floor(b.tMs / MS_1D) * MS_1D;
    const v = m.get(k);
    if (v) {
      if (b.h > v.h) v.h = b.h;
      if (b.l < v.l) v.l = b.l;
      v.c = b.c;
      v.v += b.v;
    } else {
      m.set(k, { tMs: k, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    }
  }
  return Array.from(m.values()).sort((a, b) => a.tMs - b.tMs);
}

function git(args) {
  return execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
}

function verifySelectionRepro() {
  const selDir = 'C:\\ryuka\\qf-data\\historical-5y';
  const files = [
    ['BTC/USDT', 'BTCUSDT-4h-5y.csv'],
    ['ETH/USDT', 'ETHUSDT-4h-5y.csv'],
    ['SOL/USDT', 'SOLUSDT-4h-5y.csv'],
    ['BNB/USDT', 'BNBUSDT-4h-5y.csv'],
  ];
  const allTrades = files.flatMap(([asset, fn]) => {
    const bars = loadBinanceCsvBars(path.join(selDir, fn));
    return runChandelierCtaAsset({ asset, bars, entryLen: 55, exitLen: null, atrStopMult: 2.0, chandelierMult: 3.0 });
  });
  const sum = summarizeGroup(allTrades, { replicates: 2000, seed: 42 });
  const passed = sum.n === 795 && Math.abs(sum.mean_vol_1_0x_pct - 0.389) < 0.005;
  return { passed, summary: sum, selectionTrades: allTrades };
}

function fetchJsonIPv4(urlStr) {
  return new Promise((resolve, reject) => {
    const req = https.get(urlStr, { family: 4, timeout: 15000 }, (res) => {
      if (res.statusCode && res.statusCode >= 400) {
        reject(new Error(`HTTP ${res.statusCode} for ${urlStr}`));
        res.resume();
        return;
      }
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error(`TIMEOUT for ${urlStr}`)));
    req.on('error', reject);
  });
}

async function fetch4hRange(symbol, startMs, endMs) {
  const rows = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const url = `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=4h&startTime=${cursor}&endTime=${endMs}&limit=1000`;
    const batch = await fetchJsonIPv4(url);
    if (!Array.isArray(batch) || batch.length === 0) break;
    for (const k of batch) {
      if (k[0] <= endMs && (rows.length === 0 || k[0] > rows[rows.length - 1][0])) {
        rows.push(k);
      }
    }
    const lastOpen = batch[batch.length - 1][0];
    if (lastOpen <= cursor) break;
    cursor = lastOpen + 1;
    if (batch.length < 1000) break;
  }
  return rows;
}

async function sealOosData(outDataDir) {
  fs.mkdirSync(outDataDir, { recursive: true });
  const manifests = [];
  for (const sym of OOS_SYMBOLS) {
    const rows = await fetch4hRange(sym.filePrefix, OOS_START_MS, OOS_END_MS);
    const outPath = path.join(outDataDir, `${sym.filePrefix}-4h-2017-2021.csv`);
    const buf = Buffer.from(rows.map((k) => k.join(',')).join('\n') + '\n', 'utf8');
    fs.writeFileSync(outPath, buf);
    manifests.push({
      symbol: sym.symbol,
      filename: path.basename(outPath),
      full_path: outPath,
      rows: rows.length,
      start_utc: new Date(rows[0][0]).toISOString(),
      end_utc: new Date(rows[rows.length - 1][0]).toISOString(),
      sha256: sha256Buffer(buf),
    });
  }
  const preregSha = sha256Buffer(fs.readFileSync(PREREG_DOC_PATH));
  const tagCommit = git(['rev-list', '-n', '1', 'prereg-004-locked']);
  const datasetIdentity = sha256Buffer(Buffer.from(JSON.stringify(manifests.map((m) => [m.symbol, m.sha256]))));

  const lockObj = {
    study_id: 'PREREG-004',
    status: 'LOCKED',
    created_utc: new Date().toISOString(),
    prereg_doc_path: 'research/preregistration/PREREG-004.md',
    prereg_doc_sha256: preregSha,
    prereg_locked_tag: 'prereg-004-locked',
    prereg_locked_commit: tagCommit,
    oos_dataset_identity_sha256: datasetIdentity,
    oos_files: manifests,
  };
  fs.writeFileSync(DATA_LOCK_PATH, JSON.stringify(lockObj, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ sealed: DATA_LOCK_PATH, dataset_identity: datasetIdentity, files: manifests.map((m) => ({ symbol: m.symbol, rows: m.rows, start_utc: m.start_utc, end_utc: m.end_utc })) }, null, 2));
}

function runOneShotOos(outDir) {
  const t0 = performance.now();
  const guardErrors = [];

  const status = git(['status', '--porcelain']);
  if (status.length > 0) guardErrors.push(`DIRTY_WORKING_TREE: ${status.split('\n')[0]}`);

  const lock = JSON.parse(fs.readFileSync(DATA_LOCK_PATH, 'utf8'));
  const docShaNow = sha256Buffer(fs.readFileSync(PREREG_DOC_PATH));
  if (docShaNow !== lock.prereg_doc_sha256) guardErrors.push('PREREG_004_DOC_SHA256_MISMATCH');
  const tagCommitNow = git(['rev-list', '-n', '1', 'prereg-004-locked']);
  if (tagCommitNow !== lock.prereg_locked_commit) guardErrors.push('PREREG_004_TAG_COMMIT_MISMATCH');

  for (const f of lock.oos_files) {
    if (!fs.existsSync(f.full_path)) {
      guardErrors.push(`MISSING_OOS_FILE: ${f.full_path}`);
      continue;
    }
    const shaNow = sha256Buffer(fs.readFileSync(f.full_path));
    if (shaNow !== f.sha256) guardErrors.push(`OOS_HASH_MISMATCH: ${f.filename}`);
  }

  const repro = verifySelectionRepro();
  if (!repro.passed) guardErrors.push(`SELECTION_REPRO_FAILED: n=${repro.summary.n}, mean=${repro.summary.mean_vol_1_0x_pct}`);

  if (guardErrors.length > 0) {
    console.error('[PREREG-004] INVALID — Run Guards Failed:', guardErrors);
    process.exit(1);
  }

  // Load 2017-2021 OOS data & check quality
  const perAssetData = lock.oos_files.map((f) => {
    const bars4h = loadBinanceCsvBars(f.full_path);
    const quality = auditBinance4hQuality(bars4h);
    return { symbol: f.symbol, bars4h, bars1d: aggTo1d(bars4h), quality };
  });
  const qualityPassed = perAssetData.every((a) => a.quality.passed);

  // Primary confirmatory run: Chandelier_55_ATR3@4h (Vol-Parity)
  const oosTrades = perAssetData.flatMap((a) =>
    runChandelierCtaAsset({ asset: a.symbol, bars: a.bars4h, entryLen: 55, exitLen: null, atrStopMult: 2.0, chandelierMult: 3.0, shortBorrowBpsPerDay: 3.0 }),
  );
  const primarySum = summarizeGroup(oosTrades, { replicates: 10_000, seed: 42 });
  const placebo = runVolParityPlacebo(oosTrades, 500);

  // Diagnostics
  const perAssetSum = perAssetData.map((a) => ({
    symbol: a.symbol,
    ...summarizeGroup(oosTrades.filter((t) => t.asset === a.symbol), { replicates: 2_000, seed: 42 }),
  }));
  const longSum = summarizeGroup(oosTrades.filter((t) => t.dir === 'LONG'), { replicates: 2_000, seed: 42 });
  const shortSum = summarizeGroup(oosTrades.filter((t) => t.dir === 'SHORT'), { replicates: 2_000, seed: 42 });
  const era2017_2019 = summarizeGroup(oosTrades.filter((t) => t.year <= 2019), { replicates: 2_000, seed: 42 });
  const era2020_2021 = summarizeGroup(oosTrades.filter((t) => t.year >= 2020), { replicates: 2_000, seed: 42 });

  const turtle4h = summarizeGroup(
    perAssetData.flatMap((a) => runChandelierCtaAsset({ asset: a.symbol, bars: a.bars4h, entryLen: 55, exitLen: 20, atrStopMult: 2.0, chandelierMult: null })),
    { replicates: 2_000, seed: 42 },
  );
  const turtle1d = summarizeGroup(
    perAssetData.flatMap((a) => runChandelierCtaAsset({ asset: a.symbol, bars: a.bars1d, entryLen: 55, exitLen: 20, atrStopMult: 2.0, chandelierMult: null })),
    { replicates: 2_000, seed: 42 },
  );

  // Combined 2017-2026 DSR on Vol-Parity returns (descriptive, N_trials=9)
  const combRets = [...oosTrades.map((t) => t.net10Vol), ...repro.selectionTrades.map((t) => t.net10Vol)];
  const combDsr = evaluateDeflatedSharpe({
    trade_returns: combRets,
    n_trials: 9,
    trial_sharpe_variance: 0.01,
  });

  const verdict = evaluatePrereg004Verdict({
    isValid: qualityPassed && repro.passed && guardErrors.length === 0,
    tradeCount: primarySum.n,
    meanVol10: primarySum.mean_vol_1_0x_pct,
    ci95LowVol10: primarySum.ci95_vol_low_pct,
    meanVol15: primarySum.mean_vol_1_5x_pct,
    placeboPct: placebo.percentile,
  });

  const gitCommit = git(['rev-parse', 'HEAD']);
  const payload = {
    study_id: 'PREREG-004',
    verdict,
    git_commit: gitCommit,
    prereg_doc_sha256: docShaNow,
    oos_dataset_identity_sha256: lock.oos_dataset_identity_sha256,
    selection_repro_passed: repro.passed,
    selection_repro_summary: repro.summary,
    data_quality_2017_2021: perAssetData.map((a) => ({ symbol: a.symbol, ...a.quality })),
    primary_oos_2017_2021: primarySum,
    random_direction_placebo: placebo,
    per_asset: perAssetSum,
    long_vs_short: { LONG: longSum, SHORT: shortSum },
    era_segments: { '2017-2019': era2017_2019, '2020-2021': era2020_2021 },
    sibling_robustness: { Turtle_55_20_4h: turtle4h, Turtle_55_20_1d: turtle1d },
    combined_2017_2026_vol_dsr_descriptive: {
      n_combined: combRets.length,
      n_trials: 9,
      per_trade_sharpe: combDsr.per_trade_sharpe,
      deflated_sharpe_ratio: combDsr.deflated_sharpe_ratio,
    },
  };
  const deterministicResultSha256 = sha256Buffer(Buffer.from(JSON.stringify(payload)));
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'prereg-004-oos-report.json');
  if (fs.existsSync(jsonPath)) {
    const prev = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (prev.deterministic_result_sha256 && prev.deterministic_result_sha256 !== deterministicResultSha256) {
      throw new Error('INVALID_NON_DETERMINISTIC_SECOND_RUN');
    }
  }
  fs.writeFileSync(jsonPath, JSON.stringify({ ...payload, deterministic_result_sha256: deterministicResultSha256, elapsed_sec: Number(((performance.now() - t0) / 1000).toFixed(2)) }, null, 2) + '\n', 'utf8');

  const f = (v, d = 3) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
  const md = [
    '# QuantForge — Laporan Resmi PREREG-004 (Out-of-Time 2017–2021 · Multi-Asset Uncapped CTA)',
    '',
    `- **Verdict Resmi:** **\`${verdict}\`**`,
    `- **Commit Kode:** \`${gitCommit}\``,
    `- **SHA-256 PREREG-004.md:** \`${docShaNow}\``,
    `- **SHA-256 Identitas Data OOS:** \`${lock.oos_dataset_identity_sha256}\``,
    `- **SHA-256 Deterministik Hasil:** \`${deterministicResultSha256}\``,
    `- **Uji Reproduksi Seleksi 2021–2026:** \`${repro.passed ? 'PASS' : 'FAIL'}\` (\`n=${repro.summary.n}\`, Vol-Parity \`${f(repro.summary.mean_vol_1_0x_pct, 4)}\`)`,
    `- **Audit Kualitas Data 2017–2021:** \`${qualityPassed ? 'PASS' : 'FAIL'}\` (${perAssetData.map((a) => `${a.symbol}:${a.quality.bars_4h} bar, gap max ${a.quality.max_gap_hours}j`).join(' · ')})`,
    '',
    '## 1. Uji Konfirmatori Primer (Chandelier_55_ATR3@4h · Vol-Parity · B = 10.000)',
    '',
    '| Metrik | Hasil OOS 2017–2021 | Syarat Gerbang |',
    '| :--- | :--- | :--- |',
    `| Jumlah Trade (\`n\`) | **${primarySum.n}** | ≥ 100 |`,
    `| Mean **Vol-Parity** Net Return (1,0× · 12 bps) | **${f(primarySum.mean_vol_1_0x_pct, 4)}** | > 0% |`,
    `| **CI 95% Blok 5-Hari (Vol-Parity, B=10.000)** | **[${f(primarySum.ci95_vol_low_pct, 4)}, ${f(primarySum.ci95_vol_high_pct, 4)}]** | Batas bawah > 0% |`,
    `| Mean Vol-Parity Net Return (Stres 1,5× · 18 bps) | **${f(primarySum.mean_vol_1_5x_pct, 4)}** | > 0% |`,
    `| Mean Vol-Parity Net Return (Stres 2,0× · 24 bps) | ${f(primarySum.mean_vol_2_0x_pct, 4)} | Diagnostik |`,
    `| Mean Vol-Parity + **Biaya Pinjam SHORT 3 bps/hari** | **${f(primarySum.mean_vol_borrow_pct, 4)}** | Realisme Margin |`,
    `| Plasebo Arah Acak (500 seed, rasio LONG ${placebo.long_ratio_pct}%) | Persentil **${placebo.percentile}%** (plasebo ${f(placebo.mean_placebo_vol_pct, 4)}) | ≥ 95% |`,
    `| Mean Equal-Notional (1,0×) · WR · PF | ${f(primarySum.mean_equal_1_0x_pct, 4)} · ${primarySum.win_rate_pct}% · PF ${primarySum.profit_factor_vol ?? 'Inf'} | Diagnostik |`,
    '',
    '## 2. Rincian Per Aset, Arah (LONG vs SHORT), Rezim, & Saudara',
    '',
    '| Segmen | n | WR | PF (Vol) | Mean Vol-Parity 1,0× | CI 95% (Vol-Parity) | Vol + Borrow |',
    '| :--- | ---: | ---: | ---: | ---: | :--- | ---: |',
    ...perAssetSum.map((a) => `| **${a.symbol}** | ${a.n} | ${a.win_rate_pct}% | ${a.profit_factor_vol ?? 'Inf'} | ${f(a.mean_vol_1_0x_pct)} | [${f(a.ci95_vol_low_pct)}, ${f(a.ci95_vol_high_pct)}] | ${f(a.mean_vol_borrow_pct)} |`),
    `| Sisi **LONG** | ${longSum.n} | ${longSum.win_rate_pct}% | ${longSum.profit_factor_vol ?? 'Inf'} | ${f(longSum.mean_vol_1_0x_pct)} | [${f(longSum.ci95_vol_low_pct)}, ${f(longSum.ci95_vol_high_pct)}] | ${f(longSum.mean_vol_borrow_pct)} |`,
    `| Sisi **SHORT** | ${shortSum.n} | ${shortSum.win_rate_pct}% | ${shortSum.profit_factor_vol ?? 'Inf'} | ${f(shortSum.mean_vol_1_0x_pct)} | [${f(shortSum.ci95_vol_low_pct)}, ${f(shortSum.ci95_vol_high_pct)}] | ${f(shortSum.mean_vol_borrow_pct)} |`,
    `| Era **2017–2019** (Winter) | ${era2017_2019.n} | ${era2017_2019.win_rate_pct}% | ${era2017_2019.profit_factor_vol ?? 'Inf'} | ${f(era2017_2019.mean_vol_1_0x_pct)} | [${f(era2017_2019.ci95_vol_low_pct)}, ${f(era2017_2019.ci95_vol_high_pct)}] | ${f(era2017_2019.mean_vol_borrow_pct)} |`,
    `| Era **2020–2021** (Bull) | ${era2020_2021.n} | ${era2020_2021.win_rate_pct}% | ${era2020_2021.profit_factor_vol ?? 'Inf'} | ${f(era2020_2021.mean_vol_1_0x_pct)} | [${f(era2020_2021.ci95_vol_low_pct)}, ${f(era2020_2021.ci95_vol_high_pct)}] | ${f(era2020_2021.mean_vol_borrow_pct)} |`,
    `| Saudara **Turtle 55/20 @4h** | ${turtle4h.n} | ${turtle4h.win_rate_pct}% | ${turtle4h.profit_factor_vol ?? 'Inf'} | ${f(turtle4h.mean_vol_1_0x_pct)} | [${f(turtle4h.ci95_vol_low_pct)}, ${f(turtle4h.ci95_vol_high_pct)}] | ${f(turtle4h.mean_vol_borrow_pct)} |`,
    `| Saudara **Turtle 55/20 @1d** | ${turtle1d.n} | ${turtle1d.win_rate_pct}% | ${turtle1d.profit_factor_vol ?? 'Inf'} | ${f(turtle1d.mean_vol_1_0x_pct)} | [${f(turtle1d.ci95_vol_low_pct)}, ${f(turtle1d.ci95_vol_high_pct)}] | ${f(turtle1d.mean_vol_borrow_pct)} |`,
    '',
    `- **DSR Gabungan 2017–2026 (\`N_trials=9\`, \`n=${combRets.length}\`):** **${((combDsr.deflated_sharpe_ratio ?? 0) * 100).toFixed(1)}%** (per-trade Sharpe ${(combDsr.per_trade_sharpe ?? 0).toFixed(3)})`,
    '',
  ].join('\n');

  fs.writeFileSync(path.join(outDir, 'prereg-004-oos-report.md'), md, 'utf8');
  const runLogPath = 'C:\\ryuka\\qf-data\\reports\\run_log.jsonl';
  fs.mkdirSync(path.dirname(runLogPath), { recursive: true });
  fs.appendFileSync(
    runLogPath,
    JSON.stringify({
      timestamp_utc: new Date().toISOString(),
      study_id: 'PREREG-004',
      verdict,
      git_commit: gitCommit,
      prereg_doc_sha256: docShaNow,
      oos_dataset_identity_sha256: lock.oos_dataset_identity_sha256,
      deterministic_result_sha256: deterministicResultSha256,
      n_trades_oos: primarySum.n,
      mean_vol_1_0x_pct: primarySum.mean_vol_1_0x_pct,
      ci95_vol_pct: [primarySum.ci95_vol_low_pct, primarySum.ci95_vol_high_pct],
      placebo_percentile: placebo.percentile,
    }) + '\n',
    'utf8',
  );
  console.log(md);
}

async function sealOosData004B(outDataDir) {
  fs.mkdirSync(outDataDir, { recursive: true });
  const manifests = [];
  for (const sym of OOS_004B_SYMBOLS) {
    const rows = await fetch4hRange(sym.filePrefix, OOS_004B_START_MS, OOS_004B_END_MS);
    const outPath = path.join(outDataDir, `${sym.filePrefix}-4h-2019-2026.csv`);
    const buf = Buffer.from(rows.map((k) => k.join(',')).join('\n') + '\n', 'utf8');
    fs.writeFileSync(outPath, buf);
    manifests.push({
      symbol: sym.symbol,
      filename: path.basename(outPath),
      full_path: outPath,
      rows: rows.length,
      start_utc: new Date(rows[0][0]).toISOString(),
      end_utc: new Date(rows[rows.length - 1][0]).toISOString(),
      sha256: sha256Buffer(buf),
    });
  }
  const preregSha = sha256Buffer(fs.readFileSync(PREREG_004B_DOC_PATH));
  const tagCommit = git(['rev-list', '-n', '1', 'prereg-004b-locked']);
  const datasetIdentity = sha256Buffer(Buffer.from(JSON.stringify(manifests.map((m) => [m.symbol, m.sha256]))));

  const lockObj = {
    study_id: 'PREREG-004B',
    status: 'LOCKED',
    created_utc: new Date().toISOString(),
    prereg_doc_path: 'research/preregistration/PREREG-004B.md',
    prereg_doc_sha256: preregSha,
    prereg_locked_tag: 'prereg-004b-locked',
    prereg_locked_commit: tagCommit,
    oos_dataset_identity_sha256: datasetIdentity,
    oos_files: manifests,
  };
  fs.writeFileSync(DATA_LOCK_004B_PATH, JSON.stringify(lockObj, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ sealed: DATA_LOCK_004B_PATH, dataset_identity: datasetIdentity, files: manifests.map((m) => ({ symbol: m.symbol, rows: m.rows, start_utc: m.start_utc, end_utc: m.end_utc })) }, null, 2));
}

function runOneShotOos004B(outDir) {
  const t0 = performance.now();
  const guardErrors = [];

  const status = git(['status', '--porcelain']);
  if (status.length > 0) guardErrors.push(`DIRTY_WORKING_TREE: ${status.split('\n')[0]}`);

  const lock = JSON.parse(fs.readFileSync(DATA_LOCK_004B_PATH, 'utf8'));
  const docShaNow = sha256Buffer(fs.readFileSync(PREREG_004B_DOC_PATH));
  if (docShaNow !== lock.prereg_doc_sha256) guardErrors.push('PREREG_004B_DOC_SHA256_MISMATCH');
  const tagCommitNow = git(['rev-list', '-n', '1', 'prereg-004b-locked']);
  if (tagCommitNow !== lock.prereg_locked_commit) guardErrors.push('PREREG_004B_TAG_COMMIT_MISMATCH');

  for (const f of lock.oos_files) {
    if (!fs.existsSync(f.full_path)) {
      guardErrors.push(`MISSING_OOS_FILE: ${f.full_path}`);
      continue;
    }
    const shaNow = sha256Buffer(fs.readFileSync(f.full_path));
    if (shaNow !== f.sha256) guardErrors.push(`OOS_HASH_MISMATCH: ${f.filename}`);
  }

  const repro = verifySelectionRepro();
  if (!repro.passed) guardErrors.push(`SELECTION_REPRO_FAILED: n=${repro.summary.n}`);

  if (guardErrors.length > 0) {
    console.error('[PREREG-004B] INVALID — Run Guards Failed:', guardErrors);
    process.exit(1);
  }

  const perAssetData = lock.oos_files.map((f) => {
    const bars4h = loadBinanceCsvBars(f.full_path);
    const quality = auditBinance4hQuality(bars4h, 48); // PREREG-004B explicit <= 48h cap
    return { symbol: f.symbol, bars4h, bars1d: aggTo1d(bars4h), quality };
  });
  const qualityPassed = perAssetData.every((a) => a.quality.passed);

  const oosTrades = perAssetData.flatMap((a) =>
    runChandelierCtaAsset({ asset: a.symbol, bars: a.bars4h, entryLen: 55, exitLen: null, atrStopMult: 2.0, chandelierMult: 3.0, shortBorrowBpsPerDay: 3.0 }),
  );
  const primarySum = summarizeGroup(oosTrades, { replicates: 10_000, seed: 42 });
  const placebo = runVolParityPlacebo(oosTrades, 500);

  const perAssetSum = perAssetData.map((a) => ({
    symbol: a.symbol,
    ...summarizeGroup(oosTrades.filter((t) => t.asset === a.symbol), { replicates: 2_000, seed: 42 }),
  }));
  const longSum = summarizeGroup(oosTrades.filter((t) => t.dir === 'LONG'), { replicates: 2_000, seed: 42 });
  const shortSum = summarizeGroup(oosTrades.filter((t) => t.dir === 'SHORT'), { replicates: 2_000, seed: 42 });
  const era1 = summarizeGroup(oosTrades.filter((t) => t.year <= 2022), { replicates: 2_000, seed: 42 });
  const era2 = summarizeGroup(oosTrades.filter((t) => t.year >= 2023), { replicates: 2_000, seed: 42 });

  const turtle4h = summarizeGroup(
    perAssetData.flatMap((a) => runChandelierCtaAsset({ asset: a.symbol, bars: a.bars4h, entryLen: 55, exitLen: 20, atrStopMult: 2.0, chandelierMult: null })),
    { replicates: 2_000, seed: 42 },
  );
  const turtle1d = summarizeGroup(
    perAssetData.flatMap((a) => runChandelierCtaAsset({ asset: a.symbol, bars: a.bars1d, entryLen: 55, exitLen: 20, atrStopMult: 2.0, chandelierMult: null })),
    { replicates: 2_000, seed: 42 },
  );

  // Combined 2017-2026 across all studies on Vol-Parity (N_trials=10, empirical varSr=0.0025)
  const combRets = [...oosTrades.map((t) => t.net10Vol), ...repro.selectionTrades.map((t) => t.net10Vol)];
  const combDsr = evaluateDeflatedSharpe({
    trade_returns: combRets,
    n_trials: 10,
    trial_sharpe_variance: 0.0025,
  });

  const verdict = evaluatePrereg004Verdict({
    isValid: qualityPassed && repro.passed && guardErrors.length === 0,
    tradeCount: primarySum.n,
    minTrades: 200,
    meanVol10: primarySum.mean_vol_1_0x_pct,
    ci95LowVol10: primarySum.ci95_vol_low_pct,
    meanVol15: primarySum.mean_vol_1_5x_pct,
    placeboPct: placebo.percentile,
  });

  const gitCommit = git(['rev-parse', 'HEAD']);
  const payload = {
    study_id: 'PREREG-004B',
    verdict,
    git_commit: gitCommit,
    prereg_doc_sha256: docShaNow,
    oos_dataset_identity_sha256: lock.oos_dataset_identity_sha256,
    data_quality_2019_2026: perAssetData.map((a) => ({ symbol: a.symbol, ...a.quality })),
    primary_oos_2019_2026: primarySum,
    random_direction_placebo: placebo,
    per_asset: perAssetSum,
    long_vs_short: { LONG: longSum, SHORT: shortSum },
    era_segments: { '2019-2022': era1, '2023-2026': era2 },
    sibling_robustness: { Turtle_55_20_4h: turtle4h, Turtle_55_20_1d: turtle1d },
    combined_dsr_descriptive: {
      n_combined: combRets.length,
      n_trials: 10,
      per_trade_sharpe: combDsr.per_trade_sharpe,
      deflated_sharpe_ratio: combDsr.deflated_sharpe_ratio,
    },
  };
  const deterministicResultSha256 = sha256Buffer(Buffer.from(JSON.stringify(payload)));
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'prereg-004b-oos-report.json');
  if (fs.existsSync(jsonPath)) {
    const prev = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
    if (prev.deterministic_result_sha256 && prev.deterministic_result_sha256 !== deterministicResultSha256) {
      throw new Error('INVALID_NON_DETERMINISTIC_SECOND_RUN');
    }
  }
  fs.writeFileSync(jsonPath, JSON.stringify({ ...payload, deterministic_result_sha256: deterministicResultSha256, elapsed_sec: Number(((performance.now() - t0) / 1000).toFixed(2)) }, null, 2) + '\n', 'utf8');

  const f = (v, d = 3) => `${v >= 0 ? '+' : ''}${v.toFixed(d)}%`;
  const md = [
    '# QuantForge — Laporan Resmi PREREG-004B (Out-of-Time 4 Aset Baru · LTC, XRP, ADA, LINK · 2019–2026)',
    '',
    `- **Verdict Resmi:** **\`${verdict}\`**`,
    `- **Commit Kode:** \`${gitCommit}\``,
    `- **SHA-256 PREREG-004B.md:** \`${docShaNow}\``,
    `- **SHA-256 Identitas Data OOS:** \`${lock.oos_dataset_identity_sha256}\``,
    `- **SHA-256 Deterministik Hasil:** \`${deterministicResultSha256}\``,
    `- **Audit Kualitas Data (≤48j):** \`${qualityPassed ? 'PASS' : 'FAIL'}\` (${perAssetData.map((a) => `${a.symbol}:${a.quality.bars_4h} bar, gap max ${a.quality.max_gap_hours}j`).join(' · ')})`,
    '',
    '## 1. Uji Konfirmatori Primer (Chandelier_55_ATR3@4h · Vol-Parity · B = 10.000)',
    '',
    '| Metrik | Hasil OOS 4 Aset (2019–2026) | Syarat Gerbang |',
    '| :--- | :--- | :--- |',
    `| Jumlah Trade (\`n\`) | **${primarySum.n}** | ≥ 200 |`,
    `| Mean **Vol-Parity** Net Return (1,0× · 12 bps) | **${f(primarySum.mean_vol_1_0x_pct, 4)}** | > 0% |`,
    `| **CI 95% Blok 5-Hari (Vol-Parity, B=10.000)** | **[${f(primarySum.ci95_vol_low_pct, 4)}, ${f(primarySum.ci95_vol_high_pct, 4)}]** | Batas bawah > 0% |`,
    `| Mean Vol-Parity Net Return (Stres 1,5× · 18 bps) | **${f(primarySum.mean_vol_1_5x_pct, 4)}** | > 0% |`,
    `| Mean Vol-Parity Net Return (Stres 2,0× · 24 bps) | ${f(primarySum.mean_vol_2_0x_pct, 4)} | Diagnostik |`,
    `| Mean Vol-Parity + **Biaya Pinjam SHORT 3 bps/hari** | **${f(primarySum.mean_vol_borrow_pct, 4)}** | Realisme Margin |`,
    `| Plasebo Arah Acak (500 seed, rasio LONG ${placebo.long_ratio_pct}%) | Persentil **${placebo.percentile}%** (plasebo ${f(placebo.mean_placebo_vol_pct, 4)}) | ≥ 95% |`,
    `| Mean Equal-Notional (1,0×) · WR · PF | ${f(primarySum.mean_equal_1_0x_pct, 4)} · ${primarySum.win_rate_pct}% · PF ${primarySum.profit_factor_vol ?? 'Inf'} | Diagnostik |`,
    '',
    '## 2. Rincian Per Aset, Arah (LONG vs SHORT), Era, & Saudara',
    '',
    '| Segmen | n | WR | PF (Vol) | Mean Vol-Parity 1,0× | CI 95% (Vol-Parity) | Vol + Borrow |',
    '| :--- | ---: | ---: | ---: | ---: | :--- | ---: |',
    ...perAssetSum.map((a) => `| **${a.symbol}** | ${a.n} | ${a.win_rate_pct}% | ${a.profit_factor_vol ?? 'Inf'} | ${f(a.mean_vol_1_0x_pct)} | [${f(a.ci95_vol_low_pct)}, ${f(a.ci95_vol_high_pct)}] | ${f(a.mean_vol_borrow_pct)} |`),
    `| Sisi **LONG** | ${longSum.n} | ${longSum.win_rate_pct}% | ${longSum.profit_factor_vol ?? 'Inf'} | ${f(longSum.mean_vol_1_0x_pct)} | [${f(longSum.ci95_vol_low_pct)}, ${f(longSum.ci95_vol_high_pct)}] | ${f(longSum.mean_vol_borrow_pct)} |`,
    `| Sisi **SHORT** | ${shortSum.n} | ${shortSum.win_rate_pct}% | ${shortSum.profit_factor_vol ?? 'Inf'} | ${f(shortSum.mean_vol_1_0x_pct)} | [${f(shortSum.ci95_vol_low_pct)}, ${f(shortSum.ci95_vol_high_pct)}] | ${f(shortSum.mean_vol_borrow_pct)} |`,
    `| Era **2019–2022** | ${era1.n} | ${era1.win_rate_pct}% | ${era1.profit_factor_vol ?? 'Inf'} | ${f(era1.mean_vol_1_0x_pct)} | [${f(era1.ci95_vol_low_pct)}, ${f(era1.ci95_vol_high_pct)}] | ${f(era1.mean_vol_borrow_pct)} |`,
    `| Era **2023–2026** | ${era2.n} | ${era2.win_rate_pct}% | ${era2.profit_factor_vol ?? 'Inf'} | ${f(era2.mean_vol_1_0x_pct)} | [${f(era2.ci95_vol_low_pct)}, ${f(era2.ci95_vol_high_pct)}] | ${f(era2.mean_vol_borrow_pct)} |`,
    `| Saudara **Turtle 55/20 @4h** | ${turtle4h.n} | ${turtle4h.win_rate_pct}% | ${turtle4h.profit_factor_vol ?? 'Inf'} | ${f(turtle4h.mean_vol_1_0x_pct)} | [${f(turtle4h.ci95_vol_low_pct)}, ${f(turtle4h.ci95_vol_high_pct)}] | ${f(turtle4h.mean_vol_borrow_pct)} |`,
    `| Saudara **Turtle 55/20 @1d** | ${turtle1d.n} | ${turtle1d.win_rate_pct}% | ${turtle1d.profit_factor_vol ?? 'Inf'} | ${f(turtle1d.mean_vol_1_0x_pct)} | [${f(turtle1d.ci95_vol_low_pct)}, ${f(turtle1d.ci95_vol_high_pct)}] | ${f(turtle1d.mean_vol_borrow_pct)} |`,
    '',
    `- **DSR Gabungan 2019–2026 (\`N_trials=10\`, \`n=${combRets.length}\`):** **${((combDsr.deflated_sharpe_ratio ?? 0) * 100).toFixed(1)}%** (per-trade Sharpe ${(combDsr.per_trade_sharpe ?? 0).toFixed(3)})`,
    '',
  ].join('\n');

  fs.writeFileSync(path.join(outDir, 'prereg-004b-oos-report.md'), md, 'utf8');
  const runLogPath = 'C:\\ryuka\\qf-data\\reports\\run_log.jsonl';
  fs.mkdirSync(path.dirname(runLogPath), { recursive: true });
  fs.appendFileSync(
    runLogPath,
    JSON.stringify({
      timestamp_utc: new Date().toISOString(),
      study_id: 'PREREG-004B',
      verdict,
      git_commit: gitCommit,
      prereg_doc_sha256: docShaNow,
      oos_dataset_identity_sha256: lock.oos_dataset_identity_sha256,
      deterministic_result_sha256: deterministicResultSha256,
      n_trades_oos: primarySum.n,
      mean_vol_1_0x_pct: primarySum.mean_vol_1_0x_pct,
      ci95_vol_pct: [primarySum.ci95_vol_low_pct, primarySum.ci95_vol_high_pct],
      placebo_percentile: placebo.percentile,
    }) + '\n',
    'utf8',
  );
  console.log(md);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  if (process.argv.includes('--verify-repro')) {
    const r = verifySelectionRepro();
    console.log(JSON.stringify({ passed: r.passed, summary: r.summary }, null, 2));
    if (!r.passed) process.exit(1);
  } else if (process.argv.includes('--seal-data')) {
    await sealOosData('C:\\ryuka\\qf-data\\historical-2017-2021');
  } else if (process.argv.includes('--seal-data-004b')) {
    await sealOosData004B('C:\\ryuka\\qf-data\\historical-2019-2026-alt');
  } else if (process.argv.includes('--run-oos')) {
    runOneShotOos('C:\\ryuka\\qf-data\\reports\\prereg-004-oos');
  } else if (process.argv.includes('--run-oos-004b')) {
    runOneShotOos004B('C:\\ryuka\\qf-data\\reports\\prereg-004b-oos');
  } else {
    console.error('Usage: node tools/research/run-prereg-004.mjs [--verify-repro | --seal-data | --seal-data-004b | --run-oos | --run-oos-004b]');
    process.exit(2);
  }
}
