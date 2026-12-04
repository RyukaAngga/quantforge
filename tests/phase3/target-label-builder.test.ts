import { describe, test, expect } from 'vitest';
import { TargetLabelBuilder } from '../../services/feature-engine/src/labels/TargetLabelBuilder.js';
import { CanonicalCandleEvent } from '@quantforge/event-schema';

function makeCandle(idx: number, close: string): CanonicalCandleEvent {
  const start = idx * 60_000_000;
  const end = start + 60_000_000;
  return {
    event_id: `c_${idx}`,
    provider: 'binance',
    instrument: 'BTC/USDT',
    event_type: 'CANDLE',
    interval: '1m',
    start_time: start,
    end_time: end,
    open: close,
    high: close,
    low: close,
    close,
    volume: '10.0',
    quote_volume: '1000.0',
    trade_count: 10,
    is_closed: true,
    timestamps: { event_time: end, receive_time: end + 10, process_time: end + 20 },
    is_synthetic: false,
  };
}

describe('TargetLabelBuilder (Past-Only Volatility & Forward Targets)', () => {
  const builder = new TargetLabelBuilder({
    horizon: 5,
    classification_volatility_window: 20,
    threshold_multiplier: 0.5,
    supported_horizons: [1, 5, 15, 60],
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('1. Past-Only Volatility Invariance: Mutating r_t produces zero change in sigma^past_{t, K}', () => {
    // Need K=20 past returns, so 22 candles total: indices 0..21
    const candlesA: CanonicalCandleEvent[] = [];
    const candlesB: CanonicalCandleEvent[] = [];

    for (let i = 0; i < 21; i++) {
      const price = (100 + (i % 2 === 0 ? 2 : -2)).toString();
      candlesA.push(makeCandle(i, price));
      candlesB.push(makeCandle(i, price));
    }

    // Candle 21: In A, close = 105; In B, close = 500 (massive surge in r_21)
    candlesA.push(makeCandle(21, '105'));
    candlesB.push(makeCandle(21, '500'));

    // Target index is 21 (current bar t)
    const sigmaA = builder.computePastClassificationVolatility(candlesA, 21);
    const sigmaB = builder.computePastClassificationVolatility(candlesB, 21);

    expect(sigmaA).not.toBeNull();
    expect(sigmaB).not.toBeNull();
    // Invariant: Past volatility for bar 21 uses only r_20, r_19 ... r_1. It is 100% immune to r_21!
    expect(sigmaA).toBe(sigmaB);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('2. Continuous Forward Return y_{t, H} = ln(close_{t+H} / close_t)', () => {
    const candles: CanonicalCandleEvent[] = [];
    for (let i = 0; i <= 30; i++) {
      candles.push(makeCandle(i, (100 + i).toString()));
    }

    // At t = 10, H = 5: close_10 = 110, close_15 = 115
    const labels = builder.buildLabels(candles, 10, 5);
    const expectedReturn = Math.log(115 / 110);
    expect(labels.target_continuous).toBeCloseTo(expectedReturn, 10);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('3. 3-Class Classification Target Directional Assignment (+1, 0, -1)', () => {
    // Generate constant past volatility
    const candles: CanonicalCandleEvent[] = [];
    for (let i = 0; i < 25; i++) {
      candles.push(makeCandle(i, (100 + (i % 2 === 0 ? 1 : -1)).toString()));
    }

    // Target index t = 22
    const sigmaPast = builder.computePastClassificationVolatility(candles, 22)!;
    expect(sigmaPast).toBeGreaterThan(0);
    const tau = 0.5 * sigmaPast;

    // Case Up: close_{22+5} >> close_22
    const candlesUp = [...candles];
    candlesUp[27] = makeCandle(27, (100 * Math.exp(tau * 2)).toFixed(4));
    const labelsUp = builder.buildLabels(candlesUp, 22, 5);
    expect(labelsUp.target_class).toBe(1);

    // Case Down: close_{22+5} << close_22
    const candlesDown = [...candles];
    candlesDown[27] = makeCandle(27, (100 * Math.exp(-tau * 2)).toFixed(4));
    const labelsDown = builder.buildLabels(candlesDown, 22, 5);
    expect(labelsDown.target_class).toBe(-1);

    // Case Neutral: close_{22+5} ≈ close_22
    const candlesNeutral = [...candles];
    candlesNeutral[27] = makeCandle(27, '100');
    const labelsNeutral = builder.buildLabels(candlesNeutral, 22, 5);
    expect(labelsNeutral.target_class).toBe(0);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('4. Boundary Missing Target: returns null when t + H >= candles.length', () => {
    const candles: CanonicalCandleEvent[] = [];
    for (let i = 0; i < 25; i++) {
      candles.push(makeCandle(i, '100'));
    }

    // t = 22, H = 5 -> future index 27 >= 25 -> null target
    const labels = builder.buildLabels(candles, 22, 5);
    expect(labels.target_continuous).toBeNull();
    expect(labels.target_class).toBeNull();
  });
});
