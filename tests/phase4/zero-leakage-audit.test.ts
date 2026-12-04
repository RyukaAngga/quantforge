import { describe, it, expect } from 'vitest';
import { PatternEngineConfig } from '../../services/pattern-engine/src/config/PatternEngineConfig.js';
import { PatternEngine } from '../../services/pattern-engine/src/pipeline/PatternEngine.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let _seq = 0;

function resetSeq(): void { _seq = 0; }

function makeCandle(
  close: number,
  instrument = 'BTC/USDT',
  interval = '1m',
): CanonicalCandleEvent {
  _seq++;
  return {
    event_id: `evt-${_seq}`,
    event_type: 'CANDLE',
    provider: 'mock',
    instrument,
    interval,
    start_time: _seq * 60_000_000 - 60_000_000,
    end_time: _seq * 60_000_000,
    open: close.toString(),
    high: close.toString(),
    low: close.toString(),
    close: close.toString(),
    volume: '1000',
    quote_volume: '1000',
    trade_count: 10,
    is_closed: true,
    is_synthetic: true,
    timestamps: {
      event_time: _seq * 60_000_000,
      receive_time: _seq * 60_000_000 + 100,
      process_time: _seq * 60_000_000 + 200,
    },
  };
}

/**
 * Builds K+1 warm-up candles with stable prices (no returns large enough to trigger U/D).
 * Then returns additional candles for the caller to manipulate.
 */
function buildWarmupCandles(
  K: number,
  instrument = 'BTC/USDT',
  interval = '1m',
): CanonicalCandleEvent[] {
  const candles: CanonicalCandleEvent[] = [];
  for (let i = 0; i <= K; i++) {
    candles.push(makeCandle(100 + i, instrument, interval));
  }
  return candles;
}

function makeEngineWithPatterns(patterns: string[], K = 3): PatternEngine {
  const config = new PatternEngineConfig({
    volatility_window: K,
    threshold_multiplier: 0.5,
    patterns,
  });
  return new PatternEngine(config);
}

// ---------------------------------------------------------------------------
// Test A: Future Extension Invariance
// Symbols and matches up to bar t are byte-identical regardless of future candles.
// ---------------------------------------------------------------------------

describe('Zero Leakage Audit — Test A: Future Extension Invariance', () => {
  it('symbols up to bar t are identical regardless of how many future candles are appended', () => {
    resetSeq();
    const K = 3;
    const config = new PatternEngineConfig({ volatility_window: K, threshold_multiplier: 0.5 });

    // Run 1: process exactly K+2 candles (warmup + 1 symbolized)
    {
      _seq = 0;
      const engine1 = new PatternEngine(config);
      const warmup = buildWarmupCandles(K);
      for (const c of warmup) engine1.processCandle(c);
      const extraCandle = makeCandle(200); // large jump
      engine1.processCandle(extraCandle);
      const tokens1 = [...engine1.getTokenSequence()];

      // Run 2: process same K+2 then 10 more candles
      _seq = 0;
      const engine2 = new PatternEngine(config);
      for (const c of buildWarmupCandles(K)) engine2.processCandle(c);
      engine2.processCandle(makeCandle(200));
      // Append 10 more future candles
      for (let i = 0; i < 10; i++) engine2.processCandle(makeCandle(201 + i));
      const tokens2 = [...engine2.getTokenSequence()];

      // The first K+2 tokens should be identical
      const sliceLen = tokens1.length;
      for (let i = 0; i < sliceLen; i++) {
        expect(tokens2[i].symbol).toBe(tokens1[i].symbol);
        expect(tokens2[i].log_return).toBe(tokens1[i].log_return);
        expect(tokens2[i].threshold_past).toBe(tokens1[i].threshold_past);
        expect(tokens2[i].timestamp_us).toBe(tokens1[i].timestamp_us);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Test B: Future Mutation Invariance
// Mutating candles after bar t produces zero change in tokens/matches up to t.
// ---------------------------------------------------------------------------

describe('Zero Leakage Audit — Test B: Future Mutation Invariance', () => {
  it('mutating candle objects after processing does not change token state', () => {
    resetSeq();
    const K = 3;
    const config = new PatternEngineConfig({ volatility_window: K, threshold_multiplier: 0.5 });
    const engine = new PatternEngine(config);

    _seq = 0;
    const allCandles = buildWarmupCandles(K);
    allCandles.push(makeCandle(200));
    for (const c of allCandles) engine.processCandle(c);

    const tokensBefore = engine.getTokenSequence().map((t) => ({ ...t }));

    // Mutate the last candle objects in memory (these are already processed)
    for (const c of allCandles) {
      (c as Record<string, unknown>)['close'] = '999999';
      (c as Record<string, unknown>)['open'] = '999999';
    }

    const tokensAfter = engine.getTokenSequence();

    for (let i = 0; i < tokensBefore.length; i++) {
      expect(tokensAfter[i].symbol).toBe(tokensBefore[i].symbol);
      expect(tokensAfter[i].log_return).toBe(tokensBefore[i].log_return);
      expect(tokensAfter[i].threshold_past).toBe(tokensBefore[i].threshold_past);
    }
  });
});

// ---------------------------------------------------------------------------
// Test C: Deterministic Replay
// Repeated runs with identical inputs yield 100% byte-identical output.
// ---------------------------------------------------------------------------

describe('Zero Leakage Audit — Test C: Deterministic Replay', () => {
  it('two identical runs produce byte-identical tokens and match events', () => {
    const K = 3;
    const config = new PatternEngineConfig({
      volatility_window: K,
      threshold_multiplier: 0.5,
      patterns: ['UU', 'UD'],
    });

    function runEngine(): { tokens: object[]; matches: object[] } {
      _seq = 0;
      const engine = new PatternEngine(config);
      const warmup = buildWarmupCandles(K);
      const allMatches = [];
      for (const c of warmup) allMatches.push(...engine.processCandle(c));
      allMatches.push(...engine.processCandle(makeCandle(200)));
      allMatches.push(...engine.processCandle(makeCandle(50)));
      const tokens = engine.getTokenSequence().map((t) => ({ ...t }));
      return { tokens, matches: allMatches };
    }

    const run1 = runEngine();
    const run2 = runEngine();

    // Tokens must be byte-identical
    expect(JSON.stringify(run1.tokens)).toBe(JSON.stringify(run2.tokens));
    // Matches must be byte-identical
    expect(JSON.stringify(run1.matches)).toBe(JSON.stringify(run2.matches));
  });
});

// ---------------------------------------------------------------------------
// Null boundary: symbol=null MUST break KMP sequence
// ---------------------------------------------------------------------------

describe('Zero Leakage Audit — Null boundary breaks KMP sequence', () => {
  it('KMP does NOT match across null (warm-up) boundaries', () => {
    resetSeq();
    // K=3: first 3 bars → null (INSUFFICIENT_HISTORY)
    // Pattern "UD" should NOT be formed from a U before warmup and D after warmup.
    // We'll verify: the null tokens create a hard sequence break.

    const K = 3;
    const engine = makeEngineWithPatterns(['UD'], K);

    _seq = 0;
    const candles = [
      makeCandle(100),  // warmup 1 → null
      makeCandle(100),  // warmup 2 → null
      makeCandle(100),  // warmup 3 → null
      makeCandle(100),  // warmup 4 → null
      makeCandle(200),  // bar 5 (K+2) → SYMBOLIZED U (large U jump over warmup)
      makeCandle(50),   // bar 6 → SYMBOLIZED D (large drop)
    ];

    const allMatches: object[] = [];
    for (const c of candles) allMatches.push(...engine.processCandle(c));

    // Tokens: 4 nulls, then 2 valid (U, D). The UD pattern must only match within the valid segment.
    const tokens = engine.getTokenSequence();
    const validTokens = tokens.filter((t) => t.symbol !== null);
    expect(validTokens.length).toBe(2);

    // Any UD match is within the valid segment [index 4..5], not crossing nulls
    expect(allMatches.length).toBe(1);
    for (const match of allMatches as Array<{ match_start_index: number; match_end_index: number }>) {
      expect(match.match_start_index).toBe(4);
      expect(match.match_end_index).toBe(5);
    }
  });

  it('null token between two valid segments prevents cross-segment matching', () => {
    resetSeq();
    // K=3. We'll have valid sequence, then inject invalid price (zero → null), then valid.
    // Pattern UU should NOT match across the null gap.

    const K = 3;
    const engine = makeEngineWithPatterns(['UU'], K);

    _seq = 0;
    const warmup = buildWarmupCandles(K); // 4 candles (0..K)

    // Process warmup: all null
    for (const c of warmup) engine.processCandle(c);

    // Inject a big U jump → SYMBOLIZED U
    const m1 = engine.processCandle(makeCandle(300));

    // Inject a zero-price candle → null
    const m2 = engine.processCandle(makeCandle(0));

    // Inject another big jump → SYMBOLIZED U
    const m3 = engine.processCandle(makeCandle(500));

    const totalMatches = [...m1, ...m2, ...m3];

    // Total "UU" matches must be 0 because the two U symbols are separated by a null token
    expect(totalMatches.length).toBe(0);

    // Verify token sequence structure has a null token between the valid ones
    const tokens = engine.getTokenSequence();
    const nullPositions = tokens
      .map((t, i) => ({ sym: t.symbol, idx: i }))
      .filter((x) => x.sym === null)
      .map((x) => x.idx);

    expect(nullPositions).toContain(tokens.length - 2);
  });
});
