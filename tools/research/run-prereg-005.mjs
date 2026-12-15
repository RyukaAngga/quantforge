#!/usr/bin/env node
/**
 * QuantForge — PREREG-005 Official Runner & Governance Enforcer
 *
 * Global Multi-Asset Daily (`1d`) Out-of-Sample Confirmation Study for
 * Turtle 20/10 Breakout + 2.0 ATR Safety Stop + Volatility-Parity Sizing
 * across 14 completely unseen assets spanning Forex Majors, US ETFs/Gold,
 * Indonesian Blue-Chip IDX (BBCA.JK), and Fresh Crypto Spot (2010/2020 - 2026-12-14).
 *
 * Modes:
 *  --verify-repro   Reproduces 11-asset daily discovery baseline (Turtle 20/10 @1d -> n=758, +1.199%).
 *  --seal-data      Downloads 14 fresh assets outside repo WITHOUT running strategy, checks audit
 *                   metadata, and seals SHA-256 hashes -> research/preregistration/prereg-005-data-lock.json.
 *  --run-oos        Runs one-shot confirmatory PREREG-005 study on locked 14-asset dataset.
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
const { computeExecutableNetReturn, computeUtcBlockBootstrap } = await imp(
  'services/statistical-engine/dist/index.js',
);
const { evaluateDeflatedSharpe } = await imp('services/strategy-lab/dist/index.js');

export const PREREG005_MD_PATH = path.join(REPO_ROOT, 'research/preregistration/PREREG-005.md');
export const PREREG005_LOCK_PATH = path.join(
  REPO_ROOT,
  'research/preregistration/prereg-005-data-lock.json',
);

export const DATA_OUT_DIR_005 = 'C:\\ryuka\\qf-data\\prereg-005-global-1d';
export const CUTOFF_EXCLUSIVE_MS = Date.UTC(2026, 11, 15, 0, 0, 0, 0); // closed bars <= 2026-12-14
const YAHOO_START_S = Math.floor(Date.UTC(2010, 0, 1, 0, 0, 0, 0) / 1000);
const YAHOO_END_S = Math.floor(CUTOFF_EXCLUSIVE_MS / 1000);
const CRYPTO_START_MS = Date.UTC(2020, 9, 1, 0, 0, 0, 0); // 2020-10-01

export const PREREG005_ASSETS = [
  // Forex Majors (4)
  { id: 'GBPUSD', source: 'YAHOO', query: 'GBPUSD=X', assetClass: 'FOREX_MAJOR', feeBps: 1.0, slipBps: 0.8, carryBpsPerDay: 0.3, carryMode: 'ALL_POS', maxGapDays: 6, adjustDividend: false },
  { id: 'USDJPY', source: 'YAHOO', query: 'USDJPY=X', assetClass: 'FOREX_MAJOR', feeBps: 1.0, slipBps: 0.8, carryBpsPerDay: 0.3, carryMode: 'ALL_POS', maxGapDays: 6, adjustDividend: false },
  { id: 'AUDUSD', source: 'YAHOO', query: 'AUDUSD=X', assetClass: 'FOREX_MAJOR', feeBps: 1.0, slipBps: 0.8, carryBpsPerDay: 0.3, carryMode: 'ALL_POS', maxGapDays: 6, adjustDividend: false },
  { id: 'USDCHF', source: 'YAHOO', query: 'USDCHF=X', assetClass: 'FOREX_MAJOR', feeBps: 1.0, slipBps: 0.8, carryBpsPerDay: 0.3, carryMode: 'ALL_POS', maxGapDays: 6, adjustDividend: false },
  // US Commodities & ETFs (4)
  { id: 'GLD', source: 'YAHOO', query: 'GLD', assetClass: 'US_COMMODITIES_ETF', feeBps: 1.0, slipBps: 1.0, carryBpsPerDay: 0.5, carryMode: 'ALL_POS', maxGapDays: 6, adjustDividend: true },
  { id: 'SPY', source: 'YAHOO', query: 'SPY', assetClass: 'US_COMMODITIES_ETF', feeBps: 1.0, slipBps: 1.0, carryBpsPerDay: 0.5, carryMode: 'ALL_POS', maxGapDays: 6, adjustDividend: true },
  { id: 'QQQ', source: 'YAHOO', query: 'QQQ', assetClass: 'US_COMMODITIES_ETF', feeBps: 1.0, slipBps: 1.0, carryBpsPerDay: 0.5, carryMode: 'ALL_POS', maxGapDays: 6, adjustDividend: true },
  { id: 'TLT', source: 'YAHOO', query: 'TLT', assetClass: 'US_COMMODITIES_ETF', feeBps: 1.0, slipBps: 1.0, carryBpsPerDay: 0.5, carryMode: 'ALL_POS', maxGapDays: 6, adjustDividend: true },
  // Indonesian Equities IDX (1)
  { id: 'BBCA.JK', source: 'YAHOO', query: 'BBCA.JK', assetClass: 'ID_EQUITIES_IDX', feeBps: 15.0, slipBps: 5.0, carryBpsPerDay: 2.0, carryMode: 'ALL_POS', maxGapDays: 14, adjustDividend: true },
  // Fresh Crypto Spot (5)
  { id: 'DOGEUSDT', source: 'BINANCE', query: 'DOGEUSDT', assetClass: 'CRYPTO_FRESH', feeBps: 5.0, slipBps: 1.0, carryBpsPerDay: 3.0, carryMode: 'SHORT_ONLY', maxGapDays: 3, adjustDividend: false },
  { id: 'AVAXUSDT', source: 'BINANCE', query: 'AVAXUSDT', assetClass: 'CRYPTO_FRESH', feeBps: 5.0, slipBps: 1.0, carryBpsPerDay: 3.0, carryMode: 'SHORT_ONLY', maxGapDays: 3, adjustDividend: false },
  { id: 'DOTUSDT', source: 'BINANCE', query: 'DOTUSDT', assetClass: 'CRYPTO_FRESH', feeBps: 5.0, slipBps: 1.0, carryBpsPerDay: 3.0, carryMode: 'SHORT_ONLY', maxGapDays: 3, adjustDividend: false },
  { id: 'ATOMUSDT', source: 'BINANCE', query: 'ATOMUSDT', assetClass: 'CRYPTO_FRESH', feeBps: 5.0, slipBps: 1.0, carryBpsPerDay: 3.0, carryMode: 'SHORT_ONLY', maxGapDays: 3, adjustDividend: false },
  { id: 'UNIUSDT', source: 'BINANCE', query: 'UNIUSDT', assetClass: 'CRYPTO_FRESH', feeBps: 5.0, slipBps: 1.0, carryBpsPerDay: 3.0, carryMode: 'SHORT_ONLY', maxGapDays: 3, adjustDividend: false },
];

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

export function normalizeYahooDailyChart(chartJson, { adjustDividend = true, cutoffExclusiveMs = CUTOFF_EXCLUSIVE_MS } = {}) {
  const result = chartJson?.chart?.result?.[0];
  if (!result) throw new Error('YAHOO_MISSING_RESULT');
  const timestamps = result.timestamp ?? [];
  const quote = result.indicators?.quote?.[0] ?? {};
  const adjArr = result.indicators?.adjclose?.[0]?.adjclose ?? [];
  const byDayMs = new Map();

  for (let i = 0; i < timestamps.length; i++) {
    const rawTsMs = Number(timestamps[i]) * 1000;
    if (!Number.isFinite(rawTsMs)) continue;
    const d = new Date(rawTsMs);
    const dayMs = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    if (dayMs >= cutoffExclusiveMs) continue;

    const rawO = Number(quote.open?.[i]);
    const rawH = Number(quote.high?.[i]);
    const rawL = Number(quote.low?.[i]);
    const rawC = Number(quote.close?.[i]);
    const rawV = Number(quote.volume?.[i] ?? 0);
    if (!(rawO > 0 && rawH > 0 && rawL > 0 && rawC > 0)) continue;

    let factor = 1.0;
    if (adjustDividend && Number.isFinite(adjArr[i]) && adjArr[i] > 0) {
      factor = adjArr[i] / rawC;
    }
    const o = rawO * factor;
    const h = Math.max(rawH * factor, o, rawC * factor);
    const l = Math.min(rawL * factor, o, rawC * factor);
    const c = rawC * factor;

    byDayMs.set(dayMs, {
      tMs: dayMs,
      o,
      h,
      l,
      c,
      v: Number.isFinite(rawV) && rawV >= 0 ? rawV : 0,
    });
  }

  return [...byDayMs.values()].sort((a, b) => a.tMs - b.tMs);
}

export function auditDailyAssetBars(bars, maxGapDays) {
  let duplicates = 0;
  let nonMonotonic = 0;
  let invalidOhlc = 0;
  let maxGapObservedDays = 0;
  const seen = new Set();

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (seen.has(b.tMs)) duplicates++;
    seen.add(b.tMs);
    if (i > 0) {
      if (b.tMs <= bars[i - 1].tMs) nonMonotonic++;
      const gapD = (b.tMs - bars[i - 1].tMs) / 86_400_000;
      if (gapD > maxGapObservedDays) maxGapObservedDays = gapD;
    }
    if (
      !(b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0) ||
      b.h < Math.max(b.o, b.c) - 1e-12 ||
      b.l > Math.min(b.o, b.c) + 1e-12
    ) {
      invalidOhlc++;
    }
  }

  const passed =
    bars.length >= 200 &&
    duplicates === 0 &&
    nonMonotonic === 0 &&
    invalidOhlc === 0 &&
    maxGapObservedDays <= maxGapDays;

  return {
    bars: bars.length,
    duplicates,
    non_monotonic: nonMonotonic,
    invalid_ohlc: invalidOhlc,
    max_gap_days: Number(maxGapObservedDays.toFixed(2)),
    max_allowed_gap_days: maxGapDays,
    passed,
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

export function runDailyCtaAsset({
  assetMeta,
  bars,
  entryLen = 20,
  exitLen = 10,
  atrStopMult = 2.0,
  chandelierMult = null,
}) {
  const atr = computeAtrSeries(bars, 14);
  const c10 = {
    fee_bps: assetMeta.feeBps,
    fixed_slippage_bps: assetMeta.slipBps,
    latency_slippage_bps: 0,
    slippage_model: 'FIXED_BPS',
  };
  const c15 = {
    fee_bps: assetMeta.feeBps * 1.5,
    fixed_slippage_bps: assetMeta.slipBps * 1.5,
    latency_slippage_bps: 0,
    slippage_model: 'FIXED_BPS',
  };
  const c20 = {
    fee_bps: assetMeta.feeBps * 2.0,
    fixed_slippage_bps: assetMeta.slipBps * 2.0,
    latency_slippage_bps: 0,
    slippage_model: 'FIXED_BPS',
  };

  const trades = [];
  let pos = null;
  const startIdx = Math.max(entryLen, exitLen ?? 0, 20);

  for (let i = startIdx; i + 1 < bars.length; i++) {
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

      if (exitNow && exitP > 0 && pos.entryP > 0) {
        const entryUs = bars[pos.entryIdx].tMs * 1000;
        const exitUs = bars[i + 1].tMs * 1000;
        const holdDays = Math.max(0, (bars[i + 1].tMs - bars[pos.entryIdx].tMs) / 86_400_000);
        const applyCarry =
          assetMeta.carryMode === 'ALL_POS' || (assetMeta.carryMode === 'SHORT_ONLY' && pos.dir === 'SHORT');
        const carryDec = applyCarry ? (holdDays * assetMeta.carryBpsPerDay) / 10_000 : 0;

        const n10 = computeExecutableNetReturn(pos.dir, pos.entryP, exitP, c10).net_return_exact - carryDec;
        const n15 = computeExecutableNetReturn(pos.dir, pos.entryP, exitP, c15).net_return_exact - carryDec;
        const n20 = computeExecutableNetReturn(pos.dir, pos.entryP, exitP, c20).net_return_exact - carryDec;
        const rw = computeRiskWeight(pos.entryP, pos.initStopP);

        trades.push({
          asset: assetMeta.id,
          assetClass: assetMeta.assetClass,
          year: new Date(bars[pos.entryIdx].tMs).getUTCFullYear(),
          dir: pos.dir,
          entryP: pos.entryP,
          exitP,
          entryUs,
          exitUs,
          holdDays,
          riskWeight: rw,
          carryDec,
          c10,
          net10AllIn: n10,
          vol10AllIn: n10 * rw,
          vol15AllIn: n15 * rw,
          vol20AllIn: n20 * rw,
          carryMode: assetMeta.carryMode,
          carryBpsPerDay: assetMeta.carryBpsPerDay,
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

export function evaluatePrereg005Verdict({
  isValid,
  tradeCount,
  minTrades = 500,
  meanVol10AllIn,
  ci95LowVol10AllIn,
  meanVol15AllIn,
  placeboPct,
}) {
  if (!isValid) return 'INVALID';
  if (tradeCount < minTrades) return 'INCONCLUSIVE-N';
  if (meanVol10AllIn > 0 && ci95LowVol10AllIn > 0 && meanVol15AllIn > 0 && placeboPct >= 95) {
    return 'CONFIRMED';
  }
  if (meanVol10AllIn <= 0) return 'NOT CONFIRMED';
  return 'INCONCLUSIVE-POSITIVE';
}

export function runDailyPlacebo(trades, seeds = 500) {
  const n = trades.length;
  if (n === 0) return { seeds, percentile: 0, mean_placebo_vol_pct: 0, actual_vol_pct: 0, long_ratio_pct: 0 };
  const actualVol = (trades.reduce((a, t) => a + t.vol10AllIn, 0) / n) * 100;
  const longRatio = trades.filter((t) => t.dir === 'LONG').length / n;
  let beat = 0;
  let sumPl = 0;
  for (let s = 1; s <= seeds; s++) {
    const rng = mulberry32(s);
    let acc = 0;
    for (const t of trades) {
      const d = rng() < longRatio ? 'LONG' : 'SHORT';
      const applyCarry = t.carryMode === 'ALL_POS' || (t.carryMode === 'SHORT_ONLY' && d === 'SHORT');
      const carry = applyCarry ? (t.holdDays * t.carryBpsPerDay) / 10_000 : 0;
      const r = computeExecutableNetReturn(d, t.entryP, t.exitP, t.c10).net_return_exact - carry;
      acc += r * t.riskWeight;
    }
    const m = (acc / n) * 100;
    sumPl += m;
    if (m < actualVol) beat++;
  }
  return {
    seeds,
    percentile: Number(((beat / seeds) * 100).toFixed(2)),
    mean_placebo_vol_pct: Number((sumPl / seeds).toFixed(4)),
    actual_vol_pct: Number(actualVol.toFixed(4)),
    long_ratio_pct: Number((longRatio * 100).toFixed(2)),
  };
}

function summarizeSlice(trades) {
  const n = trades.length;
  if (n === 0) return { n: 0, wr_pct: 0, pf: 0, mean_vol_1x_pct: 0, ci95_low: 0, ci95_high: 0, mean_vol_15x_pct: 0 };
  const sorted = [...trades].sort((a, b) => a.exitUs - b.exitUs || a.asset.localeCompare(b.asset));
  const wins = sorted.filter((t) => t.vol10AllIn > 0).length;
  const gWin = sorted.filter((t) => t.vol10AllIn > 0).reduce((a, t) => a + t.vol10AllIn, 0);
  const gLoss = sorted.filter((t) => t.vol10AllIn < 0).reduce((a, t) => a + Math.abs(t.vol10AllIn), 0);
  const mean10 = (sorted.reduce((a, t) => a + t.vol10AllIn, 0) / n) * 100;
  const mean15 = (sorted.reduce((a, t) => a + t.vol15AllIn, 0) / n) * 100;
  const boot = computeUtcBlockBootstrap({
    trades: sorted.map((t) => ({ timestamp_us: t.exitUs, net_return: t.vol10AllIn })),
    oosStartUs: sorted[0].exitUs,
    oosEndUs: sorted[n - 1].exitUs,
    blockDays: 5,
    replicates: 3000,
    seed: 42,
  });
  return {
    n,
    wr_pct: Number(((wins / n) * 100).toFixed(2)),
    pf: Number((gLoss > 0 ? gWin / gLoss : 99).toFixed(3)),
    mean_vol_1x_pct: Number(mean10.toFixed(3)),
    ci95_low: Number((boot.ci_lower_95 * 100).toFixed(3)),
    ci95_high: Number((boot.ci_upper_95 * 100).toFixed(3)),
    mean_vol_15x_pct: Number(mean15.toFixed(3)),
  };
}

function httpGetBuffer(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        family: 4,
        headers: { 'User-Agent': 'QuantForge-Research/1.0' },
        timeout: 25_000,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`HTTP_${res.statusCode} for ${url}`));
          return;
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      },
    );
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`TIMEOUT for ${url}`)));
  });
}

async function fetchBinanceDaily(symbol) {
  const all = [];
  let cursor = CRYPTO_START_MS;
  while (cursor < CUTOFF_EXCLUSIVE_MS) {
    const url =
      `https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=1d` +
      `&startTime=${cursor}&endTime=${CUTOFF_EXCLUSIVE_MS - 1}&limit=1000`;
    const buf = await httpGetBuffer(url);
    const arr = JSON.parse(buf.toString('utf8'));
    if (!Array.isArray(arr) || arr.length === 0) break;
    for (const k of arr) {
      const tMs = Number(k[0]);
      if (tMs >= CUTOFF_EXCLUSIVE_MS) continue;
      all.push({
        tMs,
        o: Number(k[1]),
        h: Number(k[2]),
        l: Number(k[3]),
        c: Number(k[4]),
        v: Number(k[5]),
      });
    }
    const lastMs = Number(arr[arr.length - 1][0]);
    if (arr.length < 1000 || lastMs <= cursor) break;
    cursor = lastMs + 86_400_000;
  }
  const dedup = new Map();
  for (const b of all) if (b.o > 0 && b.c > 0) dedup.set(b.tMs, b);
  return [...dedup.values()].sort((a, b) => a.tMs - b.tMs);
}

function barsToCsv(bars) {
  return (
    'timestamp_ms,open,high,low,close,volume\n' +
    bars.map((b) => `${b.tMs},${b.o},${b.h},${b.l},${b.c},${b.v}`).join('\n') +
    '\n'
  );
}

function parseSavedDailyCsv(csvPath) {
  const lines = fs.readFileSync(csvPath, 'utf8').trim().split('\n');
  const bars = [];
  for (let i = 1; i < lines.length; i++) {
    const p = lines[i].split(',');
    if (p.length < 6) continue;
    bars.push({
      tMs: Number(p[0]),
      o: Number(p[1]),
      h: Number(p[2]),
      l: Number(p[3]),
      c: Number(p[4]),
      v: Number(p[5]),
    });
  }
  return bars;
}

function loadMerged4hTo1d(files) {
  const byMs = new Map();
  for (const f of files) {
    if (!fs.existsSync(f)) continue;
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      const t = line.trim();
      if (!t) continue;
      const p = t.split(',');
      const tMs = Number(p[0]);
      const o = Number(p[1]);
      const h = Number(p[2]);
      const l = Number(p[3]);
      const c = Number(p[4]);
      const v = Number(p[5] ?? 0);
      if (Number.isFinite(tMs) && o > 0 && h > 0 && l > 0 && c > 0) byMs.set(tMs, { tMs, o, h, l, c, v });
    }
  }
  const sorted4h = [...byMs.values()].sort((a, b) => a.tMs - b.tMs);
  const daily = new Map();
  const DAY = 86_400_000;
  for (const b of sorted4h) {
    const dMs = Math.floor(b.tMs / DAY) * DAY;
    const cur = daily.get(dMs);
    if (!cur) daily.set(dMs, { tMs: dMs, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    else {
      if (b.h > cur.h) cur.h = b.h;
      if (b.l < cur.l) cur.l = b.l;
      cur.c = b.c;
      cur.v += b.v;
    }
  }
  return [...daily.values()].sort((a, b) => a.tMs - b.tMs);
}

export function verifyDiscoveryBaselineRepro() {
  const QD = 'C:\\ryuka\\qf-data';
  const assets = [
    { id: 'BTC/USDT', assetClass: 'CRYPTO', files: [`${QD}\\historical-2017-2021\\BTCUSDT-4h-2017-2021.csv`, `${QD}\\historical-5y\\BTCUSDT-4h-5y.csv`], feeBps: 5, slipBps: 1, carryBpsPerDay: 3, carryMode: 'SHORT_ONLY' },
    { id: 'ETH/USDT', assetClass: 'CRYPTO', files: [`${QD}\\historical-2017-2021\\ETHUSDT-4h-2017-2021.csv`, `${QD}\\historical-5y\\ETHUSDT-4h-5y.csv`], feeBps: 5, slipBps: 1, carryBpsPerDay: 3, carryMode: 'SHORT_ONLY' },
    { id: 'BNB/USDT', assetClass: 'CRYPTO', files: [`${QD}\\historical-2017-2021\\BNBUSDT-4h-2017-2021.csv`, `${QD}\\historical-5y\\BNBUSDT-4h-5y.csv`], feeBps: 5, slipBps: 1, carryBpsPerDay: 3, carryMode: 'SHORT_ONLY' },
    { id: 'SOL/USDT', assetClass: 'CRYPTO', files: [`${QD}\\historical-5y\\SOLUSDT-4h-5y.csv`], feeBps: 5, slipBps: 1, carryBpsPerDay: 3, carryMode: 'SHORT_ONLY' },
    { id: 'LTC/USDT', assetClass: 'CRYPTO', files: [`${QD}\\historical-2019-2026-alt\\LTCUSDT-4h-2019-2026.csv`], feeBps: 5, slipBps: 1, carryBpsPerDay: 3, carryMode: 'SHORT_ONLY' },
    { id: 'XRP/USDT', assetClass: 'CRYPTO', files: [`${QD}\\historical-2019-2026-alt\\XRPUSDT-4h-2019-2026.csv`], feeBps: 5, slipBps: 1, carryBpsPerDay: 3, carryMode: 'SHORT_ONLY' },
    { id: 'ADA/USDT', assetClass: 'CRYPTO', files: [`${QD}\\historical-2019-2026-alt\\ADAUSDT-4h-2019-2026.csv`], feeBps: 5, slipBps: 1, carryBpsPerDay: 3, carryMode: 'SHORT_ONLY' },
    { id: 'LINK/USDT', assetClass: 'CRYPTO', files: [`${QD}\\historical-2019-2026-alt\\LINKUSDT-4h-2019-2026.csv`], feeBps: 5, slipBps: 1, carryBpsPerDay: 3, carryMode: 'SHORT_ONLY' },
    { id: 'PAXG/USDT', assetClass: 'GOLD_TOKEN', files: [`${QD}\\historical-5y\\PAXGUSDT-4h-5y.csv`], feeBps: 5, slipBps: 1, carryBpsPerDay: 3, carryMode: 'SHORT_ONLY' },
    { id: 'XAU/USD', assetClass: 'GOLD_SPOT', files: [`${QD}\\historical-5y\\XAUUSD-4h-5y.csv`], feeBps: 1.5, slipBps: 1.0, carryBpsPerDay: 0.5, carryMode: 'ALL_POS' },
    { id: 'EUR/USD', assetClass: 'FOREX_MAJOR', files: [`${QD}\\historical-5y\\EURUSD-4h-5y.csv`], feeBps: 1.0, slipBps: 0.8, carryBpsPerDay: 0.3, carryMode: 'ALL_POS' },
  ];
  const trades = [];
  for (const a of assets) {
    const bars = loadMerged4hTo1d(a.files);
    if (bars.length === 0) throw new Error(`MISSING_LOCAL_DISCOVERY_DATA:${a.id}`);
    trades.push(...runDailyCtaAsset({ assetMeta: a, bars, entryLen: 20, exitLen: 10 }));
  }
  const s = summarizeSlice(trades);
  const passed = s.n === 758 && Math.abs(s.mean_vol_1x_pct - 1.199) < 0.02;
  return { passed, summary: s };
}

export async function sealOosData005(outDir = DATA_OUT_DIR_005) {
  fs.mkdirSync(outDir, { recursive: true });
  const records = [];
  for (const asset of PREREG005_ASSETS) {
    let bars;
    if (asset.source === 'YAHOO') {
      const url =
        `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(asset.query)}` +
        `?interval=1d&period1=${YAHOO_START_S}&period2=${YAHOO_END_S}`;
      const buf = await httpGetBuffer(url);
      bars = normalizeYahooDailyChart(JSON.parse(buf.toString('utf8')), {
        adjustDividend: asset.adjustDividend,
      });
    } else {
      bars = await fetchBinanceDaily(asset.query);
    }
    const audit = auditDailyAssetBars(bars, asset.maxGapDays);
    const csvName = `${asset.id.replace(/[^A-Za-z0-9._-]/g, '_')}-1d.csv`;
    const csvPath = path.join(outDir, csvName);
    const csvContent = barsToCsv(bars);
    fs.writeFileSync(csvPath, csvContent, 'utf8');
    records.push({
      asset: asset.id,
      asset_class: asset.assetClass,
      source: asset.source,
      file: csvPath,
      sha256: sha256Buffer(Buffer.from(csvContent, 'utf8')),
      bytes: Buffer.byteLength(csvContent, 'utf8'),
      bars: audit.bars,
      first_utc_date: new Date(bars[0].tMs).toISOString().slice(0, 10),
      last_utc_date: new Date(bars[bars.length - 1].tMs).toISOString().slice(0, 10),
      audit,
    });
    console.log(
      `[SEAL-005] ${asset.id.padEnd(10)} | ${String(audit.bars).padStart(4)} bars | ${records.at(-1).first_utc_date}..${records.at(-1).last_utc_date} | maxGap=${audit.max_gap_days}d | audit=${audit.passed}`,
    );
  }

  const combinedIdentity = sha256Buffer(
    Buffer.from(records.map((r) => `${r.asset}:${r.sha256}`).join('\n'), 'utf8'),
  );
  const lockObj = {
    schema_version: 'prereg-005-data-lock-v1',
    sealed_at_utc: new Date().toISOString(),
    study_id: 'PREREG-005',
    prereg_doc_sha256: sha256Buffer(fs.readFileSync(PREREG005_MD_PATH)),
    combined_data_identity_sha256: combinedIdentity,
    files: records,
  };
  fs.writeFileSync(PREREG005_LOCK_PATH, JSON.stringify(lockObj, null, 2) + '\n', 'utf8');
  console.log(`[SEAL-005] Lock written -> ${PREREG005_LOCK_PATH} | identity=${combinedIdentity}`);
  return lockObj;
}

export function runOneShotOos005(reportOutDir = 'C:\\ryuka\\qf-data\\reports\\prereg-005-oos') {
  const t0 = performance.now();
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
  const lockObj = JSON.parse(fs.readFileSync(PREREG005_LOCK_PATH, 'utf8'));
  const docSha = sha256Buffer(fs.readFileSync(PREREG005_MD_PATH));
  if (docSha !== lockObj.prereg_doc_sha256) {
    throw new Error(`PREREG_005_DOC_MISMATCH: expected ${lockObj.prereg_doc_sha256}, got ${docSha}`);
  }

  const loaded = [];
  let allAuditsPass = true;
  for (const meta of PREREG005_ASSETS) {
    const rec = lockObj.files.find((f) => f.asset === meta.id);
    if (!rec || !fs.existsSync(rec.file)) throw new Error(`MISSING_LOCKED_FILE:${meta.id}`);
    const raw = fs.readFileSync(rec.file);
    const sha = sha256Buffer(raw);
    if (sha !== rec.sha256) throw new Error(`SHA_MISMATCH:${meta.id}`);
    const bars = parseSavedDailyCsv(rec.file);
    const audit = auditDailyAssetBars(bars, meta.maxGapDays);
    if (!audit.passed) allAuditsPass = false;
    loaded.push({ meta, bars, audit });
  }

  const repro = verifyDiscoveryBaselineRepro();

  const runCore = () => {
    const primary = [];
    const s55_20 = [];
    const chand = [];
    for (const { meta, bars } of loaded) {
      primary.push(...runDailyCtaAsset({ assetMeta: meta, bars, entryLen: 20, exitLen: 10 }));
      s55_20.push(...runDailyCtaAsset({ assetMeta: meta, bars, entryLen: 55, exitLen: 20 }));
      chand.push(...runDailyCtaAsset({ assetMeta: meta, bars, entryLen: 55, exitLen: null, chandelierMult: 3.0 }));
    }
    primary.sort((a, b) => a.exitUs - b.exitUs || a.asset.localeCompare(b.asset));
    return { primary, s55_20, chand };
  };

  const r1 = runCore();
  const r2 = runCore();
  const digest1 = sha256Buffer(Buffer.from(JSON.stringify(r1.primary.map((t) => [t.asset, t.exitUs, t.vol10AllIn]))));
  const digest2 = sha256Buffer(Buffer.from(JSON.stringify(r2.primary.map((t) => [t.asset, t.exitUs, t.vol10AllIn]))));
  const detMatch = digest1 === digest2;

  const trades = r1.primary;
  const n = trades.length;
  const meanVol10 = n > 0 ? (trades.reduce((a, t) => a + t.vol10AllIn, 0) / n) * 100 : 0;
  const meanVol15 = n > 0 ? (trades.reduce((a, t) => a + t.vol15AllIn, 0) / n) * 100 : 0;
  const meanVol20 = n > 0 ? (trades.reduce((a, t) => a + t.vol20AllIn, 0) / n) * 100 : 0;
  const meanEq10 = n > 0 ? (trades.reduce((a, t) => a + t.net10AllIn, 0) / n) * 100 : 0;

  const boot = computeUtcBlockBootstrap({
    trades: trades.map((t) => ({ timestamp_us: t.exitUs, net_return: t.vol10AllIn })),
    oosStartUs: trades[0].exitUs,
    oosEndUs: trades[n - 1].exitUs,
    blockDays: 5,
    replicates: 10_000,
    seed: 42,
  });
  const ciLow = boot.ci_lower_95 * 100;
  const ciHigh = boot.ci_upper_95 * 100;
  const placebo = runDailyPlacebo(trades, 500);

  const gWin = trades.filter((t) => t.vol10AllIn > 0).reduce((a, t) => a + t.vol10AllIn, 0);
  const gLoss = trades.filter((t) => t.vol10AllIn < 0).reduce((a, t) => a + Math.abs(t.vol10AllIn), 0);
  const wins = trades.filter((t) => t.vol10AllIn > 0).length;
  const wr = n > 0 ? (wins / n) * 100 : 0;
  const pf = gLoss > 0 ? gWin / gLoss : 99;

  const isValid = allAuditsPass && repro.passed && detMatch;
  const verdict = evaluatePrereg005Verdict({
    isValid,
    tradeCount: n,
    minTrades: 500,
    meanVol10AllIn: meanVol10,
    ci95LowVol10AllIn: ciLow,
    meanVol15AllIn: meanVol15,
    placeboPct: placebo.percentile,
  });

  const byClass = {
    FOREX_MAJOR: summarizeSlice(trades.filter((t) => t.assetClass === 'FOREX_MAJOR')),
    US_COMMODITIES_ETF: summarizeSlice(trades.filter((t) => t.assetClass === 'US_COMMODITIES_ETF')),
    ID_EQUITIES_IDX: summarizeSlice(trades.filter((t) => t.assetClass === 'ID_EQUITIES_IDX')),
    TRADFI_9_COMBINED: summarizeSlice(trades.filter((t) => t.assetClass !== 'CRYPTO_FRESH')),
    CRYPTO_FRESH: summarizeSlice(trades.filter((t) => t.assetClass === 'CRYPTO_FRESH')),
  };

  const byAsset = PREREG005_ASSETS.map((a) => ({
    asset: a.id,
    assetClass: a.assetClass,
    ...summarizeSlice(trades.filter((t) => t.asset === a.id)),
  }));

  const byDir = {
    LONG: summarizeSlice(trades.filter((t) => t.dir === 'LONG')),
    SHORT: summarizeSlice(trades.filter((t) => t.dir === 'SHORT')),
  };

  const byEra = {
    ERA_2010_2018: summarizeSlice(trades.filter((t) => t.year <= 2018)),
    ERA_2019_2026: summarizeSlice(trades.filter((t) => t.year >= 2019)),
  };

  const siblings = {
    Turtle_55_20_1d: summarizeSlice(r1.s55_20),
    Chandelier_55_ATR3_1d: summarizeSlice(r1.chand),
  };

  const dsrCombined = evaluateDeflatedSharpe({
    trade_returns: trades.map((t) => t.vol10AllIn),
    n_trials: 14,
    trial_sharpe_variance: 0.01,
  });

  const reportPayload = {
    study_id: 'PREREG-005',
    verdict,
    commit,
    prereg_sha256: docSha,
    data_identity_sha256: lockObj.combined_data_identity_sha256,
    result_sha256: digest1,
    repro_baseline_passed: repro.passed,
    repro_baseline_n: repro.summary.n,
    data_audit_all_passed: allAuditsPass,
    asset_audits: loaded.map((x) => ({ asset: x.meta.id, ...x.audit })),
    primary: {
      n,
      mean_vol_1x_pct: Number(meanVol10.toFixed(4)),
      ci95_low_pct: Number(ciLow.toFixed(4)),
      ci95_high_pct: Number(ciHigh.toFixed(4)),
      mean_vol_15x_pct: Number(meanVol15.toFixed(4)),
      mean_vol_20x_pct: Number(meanVol20.toFixed(4)),
      mean_equal_notional_1x_pct: Number(meanEq10.toFixed(4)),
      win_rate_pct: Number(wr.toFixed(2)),
      profit_factor: Number(pf.toFixed(3)),
      placebo,
    },
    byClass,
    byAsset,
    byDir,
    byEra,
    siblings,
    dsr_combined_14_trials: dsrCombined,
    elapsed_ms: Math.round(performance.now() - t0),
  };

  fs.mkdirSync(reportOutDir, { recursive: true });
  fs.writeFileSync(
    path.join(reportOutDir, 'prereg-005-oos-report.json'),
    JSON.stringify(reportPayload, null, 2),
    'utf8',
  );

  const md = [
    '# QuantForge — Laporan Resmi PREREG-005 (Global 14-Asset Daily CTA OOS)',
    '',
    `- **Verdict Resmi:** **\`${verdict}\`**`,
    `- **Commit Kode:** \`${commit}\``,
    `- **SHA-256 PREREG-005.md:** \`${docSha}\``,
    `- **SHA-256 Identitas Data OOS:** \`${lockObj.combined_data_identity_sha256}\``,
    `- **SHA-256 Deterministik Hasil:** \`${digest1}\``,
    `- **Reproduksi Baseline 11-Aset (\`n=758\`):** \`${repro.passed ? 'PASS' : 'FAIL'}\` · **Audit 14 Aset:** \`${allAuditsPass ? 'PASS' : 'FAIL'}\``,
    '',
    '## 1. Uji Konfirmatori Primer (Turtle_20_10@1d · Vol-Parity · All-In Cost · B = 10.000)',
    '',
    '| Metrik | Hasil OOS 14 Aset Baru | Syarat Gerbang |',
    '| :--- | :--- | :--- |',
    `| Jumlah Trade (\`n\`) | **${n}** | >= 500 |`,
    `| Mean Vol-Parity All-In Return (1,0× + Carry/Borrow) | **${meanVol10 >= 0 ? '+' : ''}${meanVol10.toFixed(4)}%** | > 0% |`,
    `| CI 95% Blok 5-Hari (B=10.000, seed 42) | **[${ciLow >= 0 ? '+' : ''}${ciLow.toFixed(4)}%, ${ciHigh >= 0 ? '+' : ''}${ciHigh.toFixed(4)}%]** | Batas bawah > 0% |`,
    `| Mean Vol-Parity All-In (Stres 1,5× + Carry/Borrow) | **${meanVol15 >= 0 ? '+' : ''}${meanVol15.toFixed(4)}%** | > 0% |`,
    `| Mean Vol-Parity All-In (Stres 2,0× + Carry/Borrow) | ${meanVol20 >= 0 ? '+' : ''}${meanVol20.toFixed(4)}% | Diagnostik |`,
    `| Plasebo Arah Acak (500 seed, LONG ${placebo.long_ratio_pct}%) | Persentil **${placebo.percentile}%** (plasebo ${placebo.mean_placebo_vol_pct}%) | >= 95% |`,
    `| Equal-Notional 1,0× · Win Rate · Profit Factor | ${meanEq10 >= 0 ? '+' : ''}${meanEq10.toFixed(4)}% · ${wr.toFixed(2)}% · PF ${pf.toFixed(3)} | Diagnostik |`,
    '',
    '## 2. Rincian Kelas Aset, Arah, Era, & Varian Saudara',
    '',
    '| Segmen | n | WR | PF | Mean Vol 1,0× | CI 95% | Mean Vol 1,5× |',
    '| :--- | ---: | ---: | ---: | ---: | :--- | ---: |',
    ...Object.entries(byClass).map(
      ([k, v]) => `| Kelas **${k}** | ${v.n} | ${v.wr_pct}% | ${v.pf} | ${v.mean_vol_1x_pct >= 0 ? '+' : ''}${v.mean_vol_1x_pct}% | [${v.ci95_low}%, ${v.ci95_high}%] | ${v.mean_vol_15x_pct >= 0 ? '+' : ''}${v.mean_vol_15x_pct}% |`,
    ),
    ...byAsset.map(
      (v) => `| Aset **${v.asset}** (${v.assetClass}) | ${v.n} | ${v.wr_pct}% | ${v.pf} | ${v.mean_vol_1x_pct >= 0 ? '+' : ''}${v.mean_vol_1x_pct}% | [${v.ci95_low}%, ${v.ci95_high}%] | ${v.mean_vol_15x_pct >= 0 ? '+' : ''}${v.mean_vol_15x_pct}% |`,
    ),
    `| Sisi **LONG** | ${byDir.LONG.n} | ${byDir.LONG.wr_pct}% | ${byDir.LONG.pf} | ${byDir.LONG.mean_vol_1x_pct >= 0 ? '+' : ''}${byDir.LONG.mean_vol_1x_pct}% | [${byDir.LONG.ci95_low}%, ${byDir.LONG.ci95_high}%] | ${byDir.LONG.mean_vol_15x_pct}% |`,
    `| Sisi **SHORT** | ${byDir.SHORT.n} | ${byDir.SHORT.wr_pct}% | ${byDir.SHORT.pf} | ${byDir.SHORT.mean_vol_1x_pct >= 0 ? '+' : ''}${byDir.SHORT.mean_vol_1x_pct}% | [${byDir.SHORT.ci95_low}%, ${byDir.SHORT.ci95_high}%] | ${byDir.SHORT.mean_vol_15x_pct}% |`,
    `| Era **2010–2018** | ${byEra.ERA_2010_2018.n} | ${byEra.ERA_2010_2018.wr_pct}% | ${byEra.ERA_2010_2018.pf} | ${byEra.ERA_2010_2018.mean_vol_1x_pct >= 0 ? '+' : ''}${byEra.ERA_2010_2018.mean_vol_1x_pct}% | [${byEra.ERA_2010_2018.ci95_low}%, ${byEra.ERA_2010_2018.ci95_high}%] | ${byEra.ERA_2010_2018.mean_vol_15x_pct}% |`,
    `| Era **2019–2026** | ${byEra.ERA_2019_2026.n} | ${byEra.ERA_2019_2026.wr_pct}% | ${byEra.ERA_2019_2026.pf} | ${byEra.ERA_2019_2026.mean_vol_1x_pct >= 0 ? '+' : ''}${byEra.ERA_2019_2026.mean_vol_1x_pct}% | [${byEra.ERA_2019_2026.ci95_low}%, ${byEra.ERA_2019_2026.ci95_high}%] | ${byEra.ERA_2019_2026.mean_vol_15x_pct}% |`,
    `| Saudara **Turtle 55/20 @1d** | ${siblings.Turtle_55_20_1d.n} | ${siblings.Turtle_55_20_1d.wr_pct}% | ${siblings.Turtle_55_20_1d.pf} | ${siblings.Turtle_55_20_1d.mean_vol_1x_pct >= 0 ? '+' : ''}${siblings.Turtle_55_20_1d.mean_vol_1x_pct}% | [${siblings.Turtle_55_20_1d.ci95_low}%, ${siblings.Turtle_55_20_1d.ci95_high}%] | ${siblings.Turtle_55_20_1d.mean_vol_15x_pct}% |`,
    `| Saudara **Chandelier 55/ATR3 @1d** | ${siblings.Chandelier_55_ATR3_1d.n} | ${siblings.Chandelier_55_ATR3_1d.wr_pct}% | ${siblings.Chandelier_55_ATR3_1d.pf} | ${siblings.Chandelier_55_ATR3_1d.mean_vol_1x_pct >= 0 ? '+' : ''}${siblings.Chandelier_55_ATR3_1d.mean_vol_1x_pct}% | [${siblings.Chandelier_55_ATR3_1d.ci95_low}%, ${siblings.Chandelier_55_ATR3_1d.ci95_high}%] | ${siblings.Chandelier_55_ATR3_1d.mean_vol_15x_pct}% |`,
    '',
    `- **DSR Deskriptif (\`N_trials=14\`, \`n=${n}\`):** **${((dsrCombined.deflated_sharpe_ratio ?? 0) * 100).toFixed(1)}%** (per-trade Sharpe ${(dsrCombined.per_trade_sharpe ?? 0).toFixed(3)})`,
  ].join('\n');

  fs.writeFileSync(path.join(reportOutDir, 'prereg-005-oos-report.md'), md + '\n', 'utf8');
  console.log(md);
  return reportPayload;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isMain) {
  if (process.argv.includes('--verify-repro')) {
    const r = verifyDiscoveryBaselineRepro();
    console.log(JSON.stringify(r, null, 2));
    if (!r.passed) process.exit(1);
  } else if (process.argv.includes('--seal-data')) {
    await sealOosData005();
  } else if (process.argv.includes('--run-oos')) {
    runOneShotOos005();
  } else {
    console.error('Usage: node tools/research/run-prereg-005.mjs [--verify-repro | --seal-data | --run-oos]');
    process.exit(2);
  }
}
