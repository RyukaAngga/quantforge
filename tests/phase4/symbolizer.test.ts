import { describe, it, expect, beforeEach } from 'vitest';
import { PatternEngineConfig } from '../../services/pattern-engine/src/config/PatternEngineConfig.js';
import { PastOnlySymbolizer } from '../../services/pattern-engine/src/symbolizer/PastOnlySymbolizer.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

let _candleSeq = 0;

function makeCandle(
  close: number,
  instrument = 'BTC/USDT',
  interval = '1m',
  timestamp_us = (_candleSeq++ + 1) * 60_000_000,
): CanonicalCandleEvent {
  return {
    event_id: `candle-${_candleSeq}`,
    event_type: 'CANDLE',
    provider: 'mock',
    instrument,
    interval,
    start_time: timestamp_us - 60_000_000,
    end_time: timestamp_us,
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
      event_time: timestamp_us,
      receive_time: timestamp_us + 100,
      process_time: timestamp_us + 200,
    },
  };
}

/** Build K+2 candles with controlled log returns. */
function buildCandleSequence(
  closePrices: number[],
  instrument = 'BTC/USDT',
  interval = '1m',
): CanonicalCandleEvent[] {
  _candleSeq = 0;
  return closePrices.map((p) => makeCandle(p, instrument, interval));
}

function makeSymbolizer(K = 20, k = 0.5): PastOnlySymbolizer {
  const config = new PatternEngineConfig({ volatility_window: K, threshold_multiplier: k });
  return new PastOnlySymbolizer(config);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('PastOnlySymbolizer — warm-up / INSUFFICIENT_HISTORY', () => {
  it('returns INSUFFICIENT_HISTORY for the first K+1 bars (K=20)', () => {
    const sym = makeSymbolizer(20);
    // Need K+2 = 22 prices for the first valid symbol.
    // So first 21 calls (bars 1..K+1) => INSUFFICIENT_HISTORY.
    for (let i = 1; i <= 21; i++) {
      const token = sym.symbolize(makeCandle(100 + i));
      expect(token.symbol).toBeNull();
      expect(token.status).toBe('INSUFFICIENT_HISTORY');
      expect(token.log_return).toBeNull();
      expect(token.threshold_past).toBeNull();
    }
  });

  it('returns SYMBOLIZED on bar K+2 = 22 (first valid bar)', () => {
    const sym = makeSymbolizer(20);
    for (let i = 1; i <= 21; i++) sym.symbolize(makeCandle(100 + i));
    const token = sym.symbolize(makeCandle(122)); // bar 22
    expect(token.symbol).not.toBeNull();
    expect(token.status).toBe('SYMBOLIZED');
    expect(token.log_return).not.toBeNull();
    expect(token.threshold_past).not.toBeNull();
  });

  it('works correctly for K=3 (small window): first valid bar is K+2 = 5', () => {
    const sym = makeSymbolizer(3);
    // bars 1, 2, 3, 4 → INSUFFICIENT_HISTORY (need 5 prices total)
    sym.symbolize(makeCandle(100));
    sym.symbolize(makeCandle(101));
    sym.symbolize(makeCandle(102));
    sym.symbolize(makeCandle(103));
    expect(sym.symbolize(makeCandle(104)).status).toBe('SYMBOLIZED');
  });
});

describe('PastOnlySymbolizer — INVALID_INPUT', () => {
  it('returns INVALID_INPUT for zero close price', () => {
    const sym = makeSymbolizer();
    const token = sym.symbolize(makeCandle(0));
    expect(token.status).toBe('INVALID_INPUT');
    expect(token.symbol).toBeNull();
  });

  it('returns INVALID_INPUT for negative close price', () => {
    const sym = makeSymbolizer();
    const token = sym.symbolize(makeCandle(-1));
    expect(token.status).toBe('INVALID_INPUT');
    expect(token.symbol).toBeNull();
  });
});

describe('PastOnlySymbolizer — symbol boundary rules (U/D/N)', () => {
  /**
   * Strategy: Use K=3 for small window.
   * K+2 = 5 prices needed for first valid symbol.
   * Bars 1..4 → INSUFFICIENT_HISTORY, bar 5 → first SYMBOLIZED.
   * We do K+2 stable warmup candles, then add the test candle.
   */
  it('assigns U when r_t > +τ', () => {
    const sym = makeSymbolizer(3);
    // K=3: need 4 warmup bars, then bar 5 is first valid
    sym.symbolize(makeCandle(100));
    sym.symbolize(makeCandle(101));
    sym.symbolize(makeCandle(102));
    sym.symbolize(makeCandle(103)); // bars 1-4: INSUFFICIENT_HISTORY

    // bar 5: first valid → small return
    sym.symbolize(makeCandle(104));

    // Now inject a large upward jump: 104 → 500 (bar 6 onward)
    const token = sym.symbolize(makeCandle(500));
    expect(token.status).toBe('SYMBOLIZED');
    expect(token.symbol).toBe('U');
    expect(token.log_return).toBeGreaterThan(0);
  });

  it('assigns D when r_t < -τ', () => {
    const sym = makeSymbolizer(3);
    sym.symbolize(makeCandle(100));
    sym.symbolize(makeCandle(101));
    sym.symbolize(makeCandle(102));
    sym.symbolize(makeCandle(103));
    sym.symbolize(makeCandle(104)); // first valid

    // Large downward jump: 104 → 10
    const token = sym.symbolize(makeCandle(10));
    expect(token.status).toBe('SYMBOLIZED');
    expect(token.symbol).toBe('D');
    expect(token.log_return).toBeLessThan(0);
  });

  it('assigns N when |r_t| ≤ τ (equality case → N)', () => {
    const sym = makeSymbolizer(3);
    // Stable prices: zero returns → zero volatility threshold → any zero return = N
    sym.symbolize(makeCandle(100));
    sym.symbolize(makeCandle(100));
    sym.symbolize(makeCandle(100));
    sym.symbolize(makeCandle(100)); // bars 1-4: INSUFFICIENT_HISTORY
    sym.symbolize(makeCandle(100)); // bar 5: first valid, r_t = 0, τ = 0

    // r_t = 0; τ = 0; |0| ≤ 0 → N
    const token = sym.symbolize(makeCandle(100));
    expect(token.status).toBe('SYMBOLIZED');
    expect(token.symbol).toBe('N');
    expect(token.log_return).toBeCloseTo(0, 10);
  });
});

describe('PastOnlySymbolizer — leakage: r_t excluded from σ_past', () => {
  it('produces identical thresholds regardless of current r_t', () => {
    // Use K=3. Baseline prices are identical across both scenarios.
    // The only difference: the final candle close price differs.
    // If r_t is excluded from σ_past, threshold_past must be IDENTICAL.

    const config = new PatternEngineConfig({ volatility_window: 3, threshold_multiplier: 0.5 });

    function runScenario(finalClose: number): number | null {
      const sym = new PastOnlySymbolizer(config);
      const prices = [100, 101, 102, 103, finalClose];
      const candles = buildCandleSequence(prices);
      let last = null;
      for (const c of candles) {
        const t = sym.symbolize(c);
        last = t;
      }
      return last?.threshold_past ?? null;
    }

    const threshold1 = runScenario(104);  // Small up move
    const threshold2 = runScenario(200);  // Large up move

    expect(threshold1).not.toBeNull();
    expect(threshold2).not.toBeNull();

    // The past-only σ is computed from r_{t-1}, r_{t-2}, r_{t-3}:
    // These are ln(103/102), ln(102/101), ln(101/100) in both scenarios.
    // If r_t were included in σ_past, the thresholds would differ.
    // They must be equal.
    expect(threshold1).toBeCloseTo(threshold2!, 10);
  });

  it('σ_past uses exactly K returns (r_{t-1}..r_{t-K})', () => {
    const K = 3;
    const config = new PatternEngineConfig({ volatility_window: K, threshold_multiplier: 0.5 });
    const sym = new PastOnlySymbolizer(config);

    // Known prices: 100, 101, 102, 103, 104
    // After 5 candles, bar 5 is SYMBOLIZED.
    // Past returns for bar 5: r_{t-1}=ln(103/102), r_{t-2}=ln(102/101), r_{t-3}=ln(101/100)
    // Manually compute σ_past:
    const r1 = Math.log(103 / 102);
    const r2 = Math.log(102 / 101);
    const r3 = Math.log(101 / 100);
    const pastReturns = [r1, r2, r3];
    const mean = pastReturns.reduce((a, b) => a + b, 0) / 3;
    const variance = pastReturns.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (3 - 1);
    const expectedSigma = Math.sqrt(variance);
    const expectedThreshold = 0.5 * expectedSigma;

    const candles = buildCandleSequence([100, 101, 102, 103, 104]);
    let token = null;
    for (const c of candles) token = sym.symbolize(c);

    expect(token?.status).toBe('SYMBOLIZED');
    expect(token?.threshold_past).toBeCloseTo(expectedThreshold, 10);
  });
});

describe('PastOnlySymbolizer — lineage', () => {
  it('source_event_ids contains exactly one candle event_id', () => {
    const sym = makeSymbolizer(3);
    const candles = buildCandleSequence([100, 101, 102, 103, 104]);
    let last = null;
    for (const c of candles) last = sym.symbolize(c);
    expect(last?.source_event_ids).toHaveLength(1);
    expect(typeof last?.source_event_ids[0]).toBe('string');
  });

  it('instrument and interval are preserved from candle', () => {
    const sym = makeSymbolizer(3);
    const candles = buildCandleSequence([100, 101, 102, 103, 104], 'ETH/USDT', '5m');
    let last = null;
    for (const c of candles) last = sym.symbolize(c);
    expect(last?.instrument).toBe('ETH/USDT');
    expect(last?.interval).toBe('5m');
  });
});

describe('PastOnlySymbolizer — reset', () => {
  it('resets to warm-up state after reset()', () => {
    const sym = makeSymbolizer(3);
    const candles = buildCandleSequence([100, 101, 102, 103, 104]);
    for (const c of candles) sym.symbolize(c);
    sym.reset();
    // After reset, should be INSUFFICIENT_HISTORY again
    const token = sym.symbolize(makeCandle(100));
    expect(token.status).toBe('INSUFFICIENT_HISTORY');
  });
});
