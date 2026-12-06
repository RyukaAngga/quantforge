#!/usr/bin/env node
/**
 * Phase 4.1 A2(d) — Frozen Performance Gate (excluded from default `npm test`)
 *
 * Pre-implementation bounds (fixed before A3 optimization):
 *   1. PatternEngine:               100,000 bars            < 3,000 ms (< 3 s)
 *   2. PastOnlyZScoreNormalizer:    100,000 bars x 12 feats < 15,000 ms (< 15 s)
 *
 * Early-abort guard: if elapsed time already exceeds the limit before bar 100,000,
 * the check terminates early and reports FAIL so RED runs do not stall for ~40 minutes.
 *
 * Run via: npm run test:perf:phase4_1
 */
import { performance } from 'node:perf_hooks';
import {
  PatternEngine,
  PatternEngineConfig,
} from '../../services/pattern-engine/dist/index.js';
import { PastOnlyZScoreNormalizer } from '../../services/feature-engine/dist/index.js';

const N = 100_000;
const NUM_FEATURES = 12;
const PATTERN_ENGINE_LIMIT_MS = 3_000;
const NORMALIZER_LIMIT_MS = 15_000;

const INTERVAL_US = 60_000_000;
const BASE_TS = 1_700_000_000_000_000;

function makeCandles(count) {
  const candles = new Array(count);
  let price = 50_000;
  let s = 42 >>> 0;
  const rng = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    const start = BASE_TS + i * INTERVAL_US;
    const end = start + INTERVAL_US;
    const r = (rng() - 0.5) * 0.004;
    const open = price;
    const close = Math.max(100, open * (1 + r));
    price = close;
    candles[i] = {
      event_id: `perf_c_${i}`,
      event_type: 'CANDLE',
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      start_time: start,
      end_time: end,
      open: open.toFixed(2),
      high: (Math.max(open, close) * 1.0005).toFixed(2),
      low: (Math.min(open, close) * 0.9995).toFixed(2),
      close: close.toFixed(2),
      volume: '10.5',
      quote_volume: (10.5 * close).toFixed(2),
      trade_count: 15,
      is_closed: true,
      is_synthetic: true,
      timestamps: { event_time: end, receive_time: end + 50, process_time: end + 100 },
    };
  }
  return candles;
}

const candles = makeCandles(N);
let failed = false;

// 1. PatternEngine 100k bars < 3 s
{
  const pe = new PatternEngine(new PatternEngineConfig());
  let matchCount = 0;
  let completed = 0;
  const t0 = performance.now();
  let aborted = false;

  for (let i = 0; i < N; i++) {
    matchCount += pe.processCandle(candles[i]).length;
    completed = i + 1;
    if ((completed & 1023) === 0 && performance.now() - t0 > PATTERN_ENGINE_LIMIT_MS) {
      aborted = true;
      break;
    }
  }
  const elapsed = performance.now() - t0;
  const passed = !aborted && completed === N && elapsed < PATTERN_ENGINE_LIMIT_MS;
  if (!passed) failed = true;
  console.log(
    `[PERF] PatternEngine (${completed}/${N} bars, matches=${matchCount}): ${elapsed.toFixed(1)} ms | limit < ${PATTERN_ENGINE_LIMIT_MS} ms | ${passed ? 'PASS' : aborted ? 'FAIL (EARLY ABORT > LIMIT)' : 'FAIL'}`,
  );
}

// 2. PastOnlyZScoreNormalizer 100k bars x 12 active features (W=1440) < 15 s
{
  const norm = new PastOnlyZScoreNormalizer({
    window: 1440,
    clip_min: -3.0,
    clip_max: 3.0,
    epsilon: 1e-8,
  });
  const featNames = Array.from({ length: NUM_FEATURES }, (_, j) => `f_${j}`);
  let completed = 0;
  let aborted = false;
  const t0 = performance.now();

  for (let i = 0; i < N; i++) {
    for (let j = 0; j < NUM_FEATURES; j++) {
      norm.normalizeSingle(featNames[j], ((i * 31 + j * 17) % 1000) * 0.001 - 0.5);
    }
    completed = i + 1;
    if ((completed & 511) === 0 && performance.now() - t0 > NORMALIZER_LIMIT_MS) {
      aborted = true;
      break;
    }
  }
  const elapsed = performance.now() - t0;
  const passed = !aborted && completed === N && elapsed < NORMALIZER_LIMIT_MS;
  if (!passed) failed = true;
  console.log(
    `[PERF] PastOnlyZScoreNormalizer (${completed}/${N} bars x ${NUM_FEATURES} features, W=1440): ${elapsed.toFixed(1)} ms | limit < ${NORMALIZER_LIMIT_MS} ms | ${passed ? 'PASS' : aborted ? 'FAIL (EARLY ABORT > LIMIT)' : 'FAIL'}`,
  );
}

const mem = process.memoryUsage();
console.log(
  `[MEM] rss=${(mem.rss / 1048576).toFixed(1)} MB heapUsed=${(mem.heapUsed / 1048576).toFixed(1)} MB`,
);

if (failed) {
  console.error('PHASE_4_1_PERF_GATE: FAIL');
  process.exit(1);
}
console.log('PHASE_4_1_PERF_GATE: PASS');
process.exit(0);
