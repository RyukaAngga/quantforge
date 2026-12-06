import { describe, it, expect } from 'vitest';
import { PatternEngine } from '../../services/pattern-engine/src/pipeline/PatternEngine.js';
import { PatternEngineConfig } from '../../services/pattern-engine/src/config/PatternEngineConfig.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { PatternMatchEvent, SymbolToken } from '../../services/pattern-engine/src/types.js';
import { sha256Canonical } from '../../services/statistical-engine/src/utils/CanonicalSerializer.js';
import { ReferencePatternEngine } from './reference/ReferencePatternEngine.js';

const INTERVAL_US = 60_000_000;
const BASE_TS = 1_700_000_000_000_000;

const SEEDS = [101, 202, 303, 404, 505, 606, 707, 808] as const;
const OVERLAPPING_PATTERNS = ['UDU', 'UUD', 'DNN', 'UNU', 'UUU', 'UU', 'UDUD', 'NNN'] as const;

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCandlesWithNulls(length: number, seed: number): CanonicalCandleEvent[] {
  const rng = createRng(seed);
  const candles: CanonicalCandleEvent[] = new Array(length);
  let price = 30_000;
  let tsOffset = 0;

  for (let i = 0; i < length; i++) {
    // Inject periodic timestamp gap
    if (i === Math.floor(length * 0.33) || i === Math.floor(length * 0.67)) {
      tsOffset += 5 * INTERVAL_US;
    }
    const start = BASE_TS + i * INTERVAL_US + tsOffset;
    const end = start + INTERVAL_US;
    const ret = (rng() - 0.5) * 0.012;
    const open = price;
    const nextPrice = Math.max(100, open * Math.exp(ret));
    price = nextPrice;

    // Force INVALID_INPUT (null symbol) at start, middle, end, and randomly (~2%)
    const forceNull =
      i === 0 ||
      i === Math.floor(length / 2) ||
      i === length - 1 ||
      (i > 25 && rng() < 0.02);

    const closeStr = forceNull ? '0' : nextPrice.toFixed(6);
    candles[i] = {
      event_id: `pe_eq_${seed}_${i}`,
      event_type: 'CANDLE',
      provider: 'mock',
      instrument: 'BTC/USDT',
      interval: '1m',
      start_time: start,
      end_time: end,
      open: open.toFixed(6),
      high: (Math.max(open, nextPrice) * 1.001).toFixed(6),
      low: (Math.min(open, nextPrice) * 0.999).toFixed(6),
      close: closeStr,
      volume: '10',
      quote_volume: (10 * nextPrice).toFixed(4),
      trade_count: 10,
      is_closed: true,
      is_synthetic: true,
      timestamps: { event_time: end, receive_time: end + 50, process_time: end + 100 },
    };
  }
  return candles;
}

function makeRandomTokens(length: number, seed: number): SymbolToken[] {
  const rng = createRng(seed ^ 0x9e3779b9);
  const tokens: SymbolToken[] = new Array(length);
  for (let i = 0; i < length; i++) {
    const forceNull =
      i === 0 || i === 1 || i === Math.floor(length / 2) || i === length - 1;
    const r = rng();
    const symbol: 'U' | 'D' | 'N' | null = forceNull
      ? null
      : r < 0.05
        ? null
        : r < 0.37
          ? 'U'
          : r < 0.69
            ? 'D'
            : 'N';
    const ts = BASE_TS + (i + 1) * INTERVAL_US;
    tokens[i] = {
      symbol,
      status: symbol === null ? 'INVALID_INPUT' : 'SYMBOLIZED',
      timestamp_us: ts,
      price_close: symbol === null ? 0 : 30_000 + i,
      log_return: symbol === null ? null : 0.001,
      threshold_past: symbol === null ? null : 0.0005,
      instrument: 'BTC/USDT',
      interval: '1m',
      source_event_ids: [`tok_${seed}_${i}`],
    };
  }
  return tokens;
}

function runStreamingChunks(
  engine: PatternEngine | ReferencePatternEngine,
  candles: CanonicalCandleEvent[],
  seed: number,
): PatternMatchEvent[] {
  const chunkSizes = [1, 2, 1, 5, 1, 13, 3, 21, 1, 8, 34, 4, 1];
  const out: PatternMatchEvent[] = [];
  let pos = 0;
  let step = seed % chunkSizes.length;
  while (pos < candles.length) {
    const sz = chunkSizes[step % chunkSizes.length];
    const slice = candles.slice(pos, Math.min(candles.length, pos + sz));
    if (sz === 1) {
      out.push(...engine.processCandle(slice[0]));
    } else {
      out.push(...engine.processBatch(slice));
    }
    pos += slice.length;
    step++;
  }
  return out;
}

type InternalDetect = {
  tokens: SymbolToken[];
  _detectMatches(onlyNewlyCompleted?: boolean): PatternMatchEvent[];
};

function sortByStreamingOrder(matches: readonly PatternMatchEvent[]): PatternMatchEvent[] {
  return [...matches].sort((a, b) => {
    if (a.match_end_index !== b.match_end_index) {
      return a.match_end_index - b.match_end_index;
    }
    return a.pattern_id.localeCompare(b.pattern_id);
  });
}

describe('Phase 4.1 A2(a) — PatternEngine Bit-Identical Equivalence vs Frozen Oracle', () => {
  const config = new PatternEngineConfig({
    patterns: [...OVERLAPPING_PATTERNS],
    threshold_multiplier: 0.5,
    volatility_window: 20,
  });

  it('exact processBatch, chunked streaming, and onlyNewlyCompleted=false match oracle across 8 seeds x {50, 500}', () => {
    for (const length of [50, 500]) {
      for (const seed of SEEDS) {
        const candles = makeCandlesWithNulls(length, seed);

        const oracleBatch = new ReferencePatternEngine(config);
        const oracleBatchRes = oracleBatch.processBatch(candles);

        const oracleStream = new ReferencePatternEngine(config);
        const oracleStreamRes = runStreamingChunks(oracleStream, candles, seed);

        const candidateBatch = new PatternEngine(config);
        const candidateBatchRes = candidateBatch.processBatch(candles);

        const candidateStream = new PatternEngine(config);
        const candidateStreamRes = runStreamingChunks(candidateStream, candles, seed);

        const hOracle = sha256Canonical(oracleBatchRes);
        expect(sha256Canonical(oracleStreamRes)).toBe(hOracle);
        expect(sha256Canonical(candidateBatchRes)).toBe(hOracle);
        expect(sha256Canonical(candidateStreamRes)).toBe(hOracle);

        // Verify onlyNewlyCompleted = false exact raw order and fields
        const oracleFull = (oracleBatch as unknown as InternalDetect)._detectMatches(false);
        const candFull = (candidateBatch as unknown as InternalDetect)._detectMatches(false);
        expect(sha256Canonical(candFull)).toBe(sha256Canonical(oracleFull));

        // Verify transitive equivalence: sorting oracle _detectMatches(false) equals oracle processBatch
        expect(sha256Canonical(sortByStreamingOrder(oracleFull))).toBe(hOracle);
      }
    }
  });

  it('exact random-token equivalence (including null at start/mid/end & overlapping patterns) for 8 seeds x {50, 500, 5000, 20000} and onlyNewlyCompleted true/false', () => {
    for (const length of [50, 500, 5000, 20000]) {
      for (const seed of SEEDS) {
        const tokens = makeRandomTokens(length, seed);
        const oracle = new ReferencePatternEngine(config) as unknown as InternalDetect;
        const cand = new PatternEngine(config) as unknown as InternalDetect;

        oracle.tokens = tokens;
        cand.tokens = tokens;

        // onlyNewlyCompleted = false (full segment scan)
        const oracleAll = oracle._detectMatches(false);
        const candAll = cand._detectMatches(false);
        expect(sha256Canonical(candAll)).toBe(sha256Canonical(oracleAll));

        // Direct step-by-step onlyNewlyCompleted = true on {50, 500} (all 8 seeds)
        if (length <= 500) {
          const oStream = new ReferencePatternEngine(config) as unknown as InternalDetect;
          const cStream = new PatternEngine(config) as unknown as InternalDetect;
          const oOut: PatternMatchEvent[] = [];
          const cOut: PatternMatchEvent[] = [];
          for (let i = 0; i < tokens.length; i++) {
            oStream.tokens.push(tokens[i]);
            cStream.tokens.push(tokens[i]);
            oOut.push(...oStream._detectMatches(true));
            cOut.push(...cStream._detectMatches(true));
          }
          expect(sha256Canonical(cOut)).toBe(sha256Canonical(oOut));
          expect(sha256Canonical(cOut)).toBe(sha256Canonical(sortByStreamingOrder(oracleAll)));
        } else {
          // For {5000, 20000}: step cand via processCandle/onlyNewlyCompleted=true on candles (all 8 seeds)
          // and verify against oracle _detectMatches(false) sorted by exact streaming order
          // (transitive equivalence already proven directly above on oracle itself).
          const candles = makeCandlesWithNulls(length, seed);
          const candBatch = new PatternEngine(config);
          const candBatchRes = candBatch.processBatch(candles);

          const candStream = new PatternEngine(config);
          const candStreamRes = runStreamingChunks(candStream, candles, seed);

          const oracleRef = new ReferencePatternEngine(config) as unknown as InternalDetect;
          oracleRef.tokens = [...candBatch.getTokenSequence()];
          const oracleAllCandles = oracleRef._detectMatches(false);
          const oracleExpectedStream = sortByStreamingOrder(oracleAllCandles);

          expect(sha256Canonical(candBatchRes)).toBe(sha256Canonical(oracleExpectedStream));
          expect(sha256Canonical(candStreamRes)).toBe(sha256Canonical(oracleExpectedStream));
          expect(
            sha256Canonical((candBatch as unknown as InternalDetect)._detectMatches(false)),
          ).toBe(sha256Canonical(oracleAllCandles));
        }
      }
    }
  }, 60_000);

  it('direct oracle.processBatch equivalence on 1500 bars with instrument/interval boundary resets', () => {
    const partA = makeCandlesWithNulls(600, 901);
    const partB = makeCandlesWithNulls(500, 902).map((c) => ({ ...c, instrument: 'ETH/USDT' }));
    const partC = makeCandlesWithNulls(400, 903).map((c) => ({ ...c, interval: '5m' }));
    const combined = [...partA, ...partB, ...partC];

    const oracle = new ReferencePatternEngine(config);
    const cand = new PatternEngine(config);

    expect(sha256Canonical(cand.processBatch(combined))).toBe(
      sha256Canonical(oracle.processBatch(combined)),
    );
  });
});
