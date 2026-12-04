import { describe, test, expect } from 'vitest';
import { FeatureEngine } from '../../services/feature-engine/src/pipeline/FeatureEngine.js';
import { CanonicalCandleEvent } from '@quantforge/event-schema';

function generateCandles(count: number, seed: number = 42): CanonicalCandleEvent[] {
  const candles: CanonicalCandleEvent[] = [];
  let currentPrice = 100.0;

  for (let i = 0; i < count; i++) {
    // Deterministic pseudo-random price walk
    const pseudoRand = Math.sin(seed + i * 1.5);
    const returnVal = pseudoRand * 0.01;
    currentPrice = Math.max(10.0, currentPrice * (1 + returnVal));

    const open = currentPrice.toFixed(2);
    const high = (currentPrice * 1.01).toFixed(2);
    const low = (currentPrice * 0.99).toFixed(2);
    const close = (currentPrice * (1 + returnVal * 0.5)).toFixed(2);
    const volume = (100.0 + Math.abs(pseudoRand) * 50.0).toFixed(2);

    const start = i * 60_000_000;
    const end = start + 60_000_000;

    candles.push({
      event_id: `c_leakage_${i}`,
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
      trade_count: 25,
      is_closed: true,
      timestamps: { event_time: end, receive_time: end + 10, process_time: end + 20 },
      is_synthetic: false,
    });
  }

  return candles;
}

describe('Zero-Leakage Adversarial Audit Suite', () => {
  const engine = new FeatureEngine({
    ohlcv: { volatility_window: 10, momentum_window: 5, volume_ratio_window: 10 },
    normalizer: { window: 20, clip_min: -3.0, clip_max: 3.0, epsilon: 1e-8 },
    label: { horizon: 5, classification_volatility_window: 10, threshold_multiplier: 0.5 },
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('Test A — Future Extension Invariance: Features on prefix are 100% byte-identical', () => {
    const candlesShort = generateCandles(100);
    const candlesLong = generateCandles(300); // Extension with 200 future observations

    const { featureVectors: fvShort } = engine.generateFeatureVectors(candlesShort);
    const { featureVectors: fvLong } = engine.generateFeatureVectors(candlesLong);

    expect(fvShort.length).toBe(100);
    expect(fvLong.length).toBe(300);

    // Assert every feature vector in prefix 0..99 is 100% byte-identical
    for (let i = 0; i < 100; i++) {
      expect(fvShort[i].raw_features).toEqual(fvLong[i].raw_features);
      expect(fvShort[i].normalized_features).toEqual(fvLong[i].normalized_features);
      expect(fvShort[i].normalization_statuses).toEqual(fvLong[i].normalization_statuses);
      expect(fvShort[i].timestamp_us).toBe(fvLong[i].timestamp_us);
    }

    // Compare forward targets separately: only where t + H exists in BOTH datasets (i.e. i < 100 - 5)
    const labelsShort = engine.generateLabels(candlesShort);
    const labelsLong = engine.generateLabels(candlesLong);

    for (let i = 0; i < 100 - 5; i++) {
      expect(labelsShort[i].target_continuous).toBe(labelsLong[i].target_continuous);
      expect(labelsShort[i].target_class).toBe(labelsLong[i].target_class);
    }

    // Near boundary t in [95..99], short dataset has null target while long has valid target
    for (let i = 95; i < 100; i++) {
      expect(labelsShort[i].target_continuous).toBeNull();
      expect(labelsLong[i].target_continuous).not.toBeNull();
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('Test B — Future Mutation Invariance: Mutating observations after t=50 leaves past features untouched', () => {
    const candlesBase = generateCandles(150);
    const candlesMutated = generateCandles(150);

    // Drastically mutate future observations 51..149
    for (let i = 51; i < 150; i++) {
      candlesMutated[i] = {
        ...candlesMutated[i],
        open: '999999.00',
        high: '999999.00',
        low: '999999.00',
        close: '999999.00',
        volume: '500000.00',
      };
    }

    const { featureVectors: fvBase } = engine.generateFeatureVectors(candlesBase);
    const { featureVectors: fvMutated } = engine.generateFeatureVectors(candlesMutated);

    // Features for bars 0..50 MUST remain 100% identical
    for (let i = 0; i <= 50; i++) {
      expect(fvBase[i].raw_features).toEqual(fvMutated[i].raw_features);
      expect(fvBase[i].normalized_features).toEqual(fvMutated[i].normalized_features);
      expect(fvBase[i].normalization_statuses).toEqual(fvMutated[i].normalization_statuses);
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('Test C — Prefix Determinism: Repeated runs yield 100% deterministic features and dataset identity', () => {
    const candles = generateCandles(100);

    const ds1 = engine.generateDataset(candles);
    const ds2 = engine.generateDataset(candles);

    expect(ds1.metadata.dataset_identity).toBe(ds2.metadata.dataset_identity);
    expect(ds1.rows.length).toBe(ds2.rows.length);

    for (let i = 0; i < ds1.rows.length; i++) {
      expect(ds1.rows[i]).toEqual(ds2.rows[i]);
    }
  });
});
