import { describe, test, expect } from 'vitest';
import { FeatureEngine } from '../../services/feature-engine/src/pipeline/FeatureEngine.js';
import { CanonicalCandleEvent } from '@quantforge/event-schema';

function generateCandles(count: number): CanonicalCandleEvent[] {
  const candles: CanonicalCandleEvent[] = [];
  for (let i = 0; i < count; i++) {
    const start = i * 60_000_000;
    const end = start + 60_000_000;
    candles.push({
      event_id: `c_split_${i}`,
      provider: 'binance',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      interval: '1m',
      start_time: start,
      end_time: end,
      open: '100.0',
      high: '101.0',
      low: '99.0',
      close: (100 + (i % 5)).toString(),
      volume: '10.0',
      quote_volume: '1000.0',
      trade_count: 10,
      is_closed: true,
      timestamps: { event_time: end, receive_time: end + 10, process_time: end + 20 },
      is_synthetic: false,
    });
  }
  return candles;
}

describe('Purging & Embargo Protocol (Information Interval Overlap & Temporal Buffering)', () => {
  const H = 5;
  const E = 5;
  const engine = new FeatureEngine({
    ohlcv: { volatility_window: 5, momentum_window: 5, volume_ratio_window: 5 },
    normalizer: { window: 10, clip_min: -3.0, clip_max: 3.0, epsilon: 1e-8 },
    label: { horizon: H, classification_volatility_window: 5, threshold_multiplier: 0.5 },
    split: { train_ratio: 0.60, validation_ratio: 0.20, test_ratio: 0.20, embargo_bars: E },
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('1. Interval Purging & Embargo: Flags training observations overlapping evaluation split as PURGED and buffer as EMBARGOED', () => {
    // Engine where horizon H=8 exceeds embargo window E=5, forcing train samples near boundary to be PURGED
    const purgeEngine = new FeatureEngine({
      ohlcv: { volatility_window: 5, momentum_window: 5, volume_ratio_window: 5 },
      normalizer: { window: 10, clip_min: -3.0, clip_max: 3.0, epsilon: 1e-8 },
      label: { horizon: 8, classification_volatility_window: 5, threshold_multiplier: 0.5 },
      split: { train_ratio: 0.60, validation_ratio: 0.20, test_ratio: 0.20, embargo_bars: 5 },
    });

    const candles = generateCandles(100);
    const dataset = purgeEngine.generateDataset(candles);

    const purgedRows = dataset.rows.filter((r) => r.exclusion_reason === 'PURGED');
    const embargoedRows = dataset.rows.filter((r) => r.exclusion_reason === 'EMBARGOED');

    // Verify both PURGED and EMBARGOED rows are present and correctly tagged
    expect(embargoedRows.length).toBeGreaterThan(0);
    expect(purgedRows.length).toBeGreaterThan(0);
    expect(dataset.metadata.embargoed_rows).toBe(embargoedRows.length);
    expect(dataset.metadata.purged_rows).toBe(purgedRows.length);

    for (const r of embargoedRows) {
      expect(r.is_ml_ready).toBe(false);
      expect(r.exclusion_reason).toBe('EMBARGOED');
    }

    for (const r of purgedRows) {
      expect(r.is_ml_ready).toBe(false);
      expect(r.exclusion_reason).toBe('PURGED');
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('2. ML-Readiness Invariant: is_ml_ready === true IFF exclusion_reason === null', () => {
    const candles = generateCandles(100);
    const dataset = engine.generateDataset(candles);

    for (const row of dataset.rows) {
      if (row.exclusion_reason === null) {
        expect(row.is_ml_ready).toBe(true);
      } else {
        expect(row.is_ml_ready).toBe(false);
      }
    }

    expect(dataset.metadata.ml_ready_rows).toBe(
      dataset.rows.filter((r) => r.is_ml_ready).length
    );
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('3. Decoupled Split Type and Exclusion Reason', () => {
    const candles = generateCandles(100);
    const dataset = engine.generateDataset(candles);

    const trainRows = dataset.rows.filter((r) => r.split_type === 'TRAIN');
    const valRows = dataset.rows.filter((r) => r.split_type === 'VALIDATION');
    const testRows = dataset.rows.filter((r) => r.split_type === 'TEST');

    expect(trainRows.length).toBeGreaterThan(0);
    expect(valRows.length).toBeGreaterThan(0);
    expect(testRows.length).toBeGreaterThan(0);

    // Both purged, warmup, and embargoed rows still retain their structural split_type
    const warmupRow = dataset.rows[0];
    expect(warmupRow.split_type).toBe('TRAIN');
    expect(warmupRow.exclusion_reason).toBe('INSUFFICIENT_HISTORY');
  });
});
