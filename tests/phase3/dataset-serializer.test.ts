import { describe, test, expect } from 'vitest';
import { FeatureEngine } from '../../services/feature-engine/src/pipeline/FeatureEngine.js';
import { DatasetSerializer } from '../../services/feature-engine/src/serializer/DatasetSerializer.js';
import { CanonicalCandleEvent } from '@quantforge/event-schema';

function generateCandles(count: number): CanonicalCandleEvent[] {
  const candles: CanonicalCandleEvent[] = [];
  for (let i = 0; i < count; i++) {
    const start = i * 60_000_000;
    const end = start + 60_000_000;
    candles.push({
      event_id: `c_ser_${i}`,
      provider: 'binance',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      interval: '1m',
      start_time: start,
      end_time: end,
      open: '100.0',
      high: '102.0',
      low: '98.0',
      close: (100 + (i % 3)).toString(),
      volume: '15.0',
      quote_volume: '1500.0',
      trade_count: 10,
      is_closed: true,
      timestamps: { event_time: end, receive_time: end + 10, process_time: end + 20 },
      is_synthetic: false,
    });
  }
  return candles;
}

describe('DatasetSerializer (Deterministic Identity & Export Integrity)', () => {
  const engine = new FeatureEngine({
    ohlcv: { volatility_window: 5, momentum_window: 5, volume_ratio_window: 5 },
    normalizer: { window: 10, clip_min: -3.0, clip_max: 3.0, epsilon: 1e-8 },
    label: { horizon: 5, classification_volatility_window: 5, threshold_multiplier: 0.5 },
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('1. Serialization Round-Trip: JSON serialization preserves all rows and metadata', () => {
    const candles = generateCandles(50);
    const originalDataset = engine.generateDataset(candles, undefined, 1700000000000);

    const json = DatasetSerializer.serialize(originalDataset);
    expect(typeof json).toBe('string');
    expect(json.length).toBeGreaterThan(0);

    const deserialized = DatasetSerializer.deserialize(json);

    expect(deserialized.metadata.dataset_identity).toBe(originalDataset.metadata.dataset_identity);
    expect(deserialized.metadata.total_rows).toBe(originalDataset.metadata.total_rows);
    expect(deserialized.rows.length).toBe(originalDataset.rows.length);
    expect(DatasetSerializer.isDeterministicMatch(originalDataset, deserialized)).toBe(true);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('2. Deterministic Identity Hash: created_at_us does NOT alter dataset_identity hash', () => {
    const candles = generateCandles(50);

    const datasetTimeA = engine.generateDataset(candles, undefined, 1000000);
    const datasetTimeB = engine.generateDataset(candles, undefined, 999999999999);

    // Wall-clock metadata differs
    expect(datasetTimeA.metadata.created_at_us).not.toBe(datasetTimeB.metadata.created_at_us);

    // But canonical dataset_identity hash MUST be 100% byte-identical
    expect(datasetTimeA.metadata.dataset_identity).toBe(datasetTimeB.metadata.dataset_identity);
    expect(DatasetSerializer.isDeterministicMatch(datasetTimeA, datasetTimeB)).toBe(true);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('3. Deterministic Match detects alterations in features or configuration', () => {
    const candles = generateCandles(50);
    const datasetA = engine.generateDataset(candles);
    const datasetB = engine.generateDataset(candles);

    expect(DatasetSerializer.isDeterministicMatch(datasetA, datasetB)).toBe(true);

    // Mutate datasetB feature
    datasetB.rows[15].features['log_return'] = 999.99;
    expect(DatasetSerializer.isDeterministicMatch(datasetA, datasetB)).toBe(false);
  });
});
