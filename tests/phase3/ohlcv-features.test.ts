import { describe, test, expect } from 'vitest';
import { OHLCVFeatureExtractor } from '../../services/feature-engine/src/extractors/OHLCVFeatureExtractor.js';
import { CanonicalCandleEvent } from '@quantforge/event-schema';

function makeCandle(
  idx: number,
  open: string,
  high: string,
  low: string,
  close: string,
  volume: string = '10.0'
): CanonicalCandleEvent {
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
    open,
    high,
    low,
    close,
    volume,
    quote_volume: (Number.parseFloat(close) * Number.parseFloat(volume)).toFixed(2),
    trade_count: 50,
    is_closed: true,
    timestamps: {
      event_time: end,
      receive_time: end + 10,
      process_time: end + 20,
    },
    is_synthetic: false,
  };
}

describe('OHLCVFeatureExtractor (Mathematical Precision & Edge Cases)', () => {
  const extractor = new OHLCVFeatureExtractor({
    volatility_window: 20,
    momentum_window: 10,
    volume_ratio_window: 20,
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('1. Sample Standard Deviation Verification: asserts sqrt(sample_variance) and NOT sample variance', () => {
    // Hand-calculated benchmark with K=2 window:
    // returns = [-0.02, +0.02], mean = 0.0
    // Sample variance = ((-0.02-0)^2 + (0.02-0)^2) / (2 - 1) = (0.0004 + 0.0004) / 1 = 0.0008
    // Expected sample standard deviation = sqrt(0.0008) ≈ 0.028284271247461902
    const smallExtractor = new OHLCVFeatureExtractor({
      volatility_window: 2,
      momentum_window: 2,
      volume_ratio_window: 2,
    });

    const c0 = makeCandle(0, '100', '100', '100', '100');
    // c1 close = 100 * exp(-0.02)
    const c1Close = (100 * Math.exp(-0.02)).toFixed(8);
    const c1 = makeCandle(1, '100', '100', c1Close, c1Close);
    // c2 close = c1Close * exp(0.02) = 100
    const c2 = makeCandle(2, c1Close, '100', c1Close, '100.00000000');

    const candles = [c0, c1, c2];
    const feat = smallExtractor.extract(candles, 2);

    expect(feat.rolling_volatility).not.toBeNull();
    const vol = feat.rolling_volatility!;

    // Assert sample standard deviation, not sample variance.
    expect(vol, 'Assert sample standard deviation, not sample variance.').toBeCloseTo(Math.sqrt(0.0008), 8);
    expect(vol, 'Must NOT equal raw sample variance 0.0008').not.toBeCloseTo(0.0008, 3);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('2. Analytical Log Returns: ln(close_t / close_{t-1})', () => {
    const c0 = makeCandle(0, '100', '100', '100', '100');
    const c1 = makeCandle(1, '100', '105', '99', '105');

    const feat0 = extractor.extract([c0], 0);
    expect(feat0.log_return).toBeNull(); // Index 0 has no t-1 candle

    const feat1 = extractor.extract([c0, c1], 1);
    const expectedLogReturn = Math.log(105 / 100);
    expect(feat1.log_return).toBeCloseTo(expectedLogReturn, 10);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('3. Relative Range, Body, and Wicks exact geometry', () => {
    // Open = 95, High = 110, Low = 90, Close = 100
    // Relative Range = (110 - 90) / 100 = 0.20
    // Relative Body = (100 - 95) / 100 = 0.05
    // Relative Upper Wick = (110 - max(95, 100)) / 100 = (110 - 100) / 100 = 0.10
    // Relative Lower Wick = (min(95, 100) - 90) / 100 = (95 - 90) / 100 = 0.05
    const candle = makeCandle(0, '95', '110', '90', '100');
    const feat = extractor.extract([candle], 0);

    expect(feat.relative_range).toBeCloseTo(0.20, 8);
    expect(feat.relative_body).toBeCloseTo(0.05, 8);
    expect(feat.relative_upper_wick).toBeCloseTo(0.10, 8);
    expect(feat.relative_lower_wick).toBeCloseTo(0.05, 8);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('4. Volume Ratio: uses strictly prior K candles (t-K..t-1)', () => {
    const candles: CanonicalCandleEvent[] = [];
    // 20 prior candles with volume 10.0
    for (let i = 0; i < 20; i++) {
      candles.push(makeCandle(i, '100', '100', '100', '100', '10.0'));
    }
    // Candle at index 20 has volume 25.0
    candles.push(makeCandle(20, '100', '100', '100', '100', '25.0'));

    const featUnder = extractor.extract(candles, 19); // 19 < 20 prior candles
    expect(featUnder.volume_ratio).toBeNull();

    const feat20 = extractor.extract(candles, 20); // mean prior = 10.0, current = 25.0 -> 2.5
    expect(feat20.volume_ratio).toBeCloseTo(2.5, 8);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('5. Momentum: (close_t - close_{t-K}) / close_{t-K}', () => {
    const candles: CanonicalCandleEvent[] = [];
    // Candle 0: close = 100
    candles.push(makeCandle(0, '100', '100', '100', '100'));
    for (let i = 1; i < 10; i++) {
      candles.push(makeCandle(i, '100', '100', '100', '100'));
    }
    // Candle 10: close = 130
    candles.push(makeCandle(10, '100', '135', '99', '130'));

    const feat9 = extractor.extract(candles, 9);
    expect(feat9.momentum).toBeNull(); // Requires t >= 10

    const feat10 = extractor.extract(candles, 10);
    // (130 - 100) / 100 = 0.30
    expect(feat10.momentum).toBeCloseTo(0.30, 8);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('6. Rolling Volatility requires K returns (t >= K)', () => {
    const candles: CanonicalCandleEvent[] = [];
    for (let i = 0; i < 20; i++) {
      candles.push(makeCandle(i, '100', '101', '99', (100 + (i % 2 === 0 ? 1 : -1)).toString()));
    }
    // At index 19, we have 19 returns (since index 0 has no return) -> null
    const feat19 = extractor.extract(candles, 19);
    expect(feat19.rolling_volatility).toBeNull();

    // At index 20, we have 20 returns -> valid sample std dev
    candles.push(makeCandle(20, '100', '101', '99', '101'));
    const feat20 = extractor.extract(candles, 20);
    expect(feat20.rolling_volatility).not.toBeNull();
    expect(feat20.rolling_volatility!).toBeGreaterThan(0);
  });
});
