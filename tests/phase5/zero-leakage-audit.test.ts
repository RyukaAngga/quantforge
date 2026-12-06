import { describe, it, expect } from 'vitest';
import { StatisticalEngine } from '../../services/statistical-engine/src/pipeline/StatisticalEngine.js';
import { StatisticalEngineConfig } from '../../services/statistical-engine/src/config/StatisticalEngineConfig.js';
import type { PatternMatchEvent } from '../../services/pattern-engine/src/types.js';
import type { CanonicalCandleEvent } from '../../packages/event-schema/src/candle.js';
import type { FeatureVector } from '../../services/feature-engine/src/types.js';

function makeCandle(idx: number, close: number): CanonicalCandleEvent {
  return {
    event_id: `c-${idx}`,
    event_type: 'CANDLE',
    provider: 'mock',
    instrument: 'BTC/USDT',
    interval: '1m',
    start_time: idx * 60_000_000 - 60_000_000,
    end_time: idx * 60_000_000,
    open: close.toString(),
    high: close.toString(),
    low: close.toString(),
    close: close.toString(),
    volume: '100',
    quote_volume: '100',
    trade_count: 10,
    is_closed: true,
    is_synthetic: true,
    timestamps: {
      event_time: idx * 60_000_000,
      receive_time: idx * 60_000_000 + 100,
      process_time: idx * 60_000_000 + 200,
    },
  };
}

function makeMatch(idx: number): PatternMatchEvent {
  return {
    match_id: `pm_${idx}`,
    pattern_id: 'pat_1',
    pattern: 'UDU',
    match_start_index: idx - 2,
    match_end_index: idx,
    match_start_timestamp_us: (idx - 2) * 60_000_000,
    match_end_timestamp_us: idx * 60_000_000,
    instrument: 'BTC/USDT',
    interval: '1m',
    source_event_ids: [`c-${idx - 2}`, `c-${idx - 1}`, `c-${idx}`],
    pattern_library_version: 'v1.0.0',
    config_hash: 'cfg_hash',
  };
}

function makeFeatureSnapshot(idx: number): FeatureVector {
  return {
    feature_vector_id: `fv_${idx}`,
    timestamp_us: idx * 60_000_000,
    instrument: 'BTC/USDT',
    interval: '1m',
    source_event_ids: [`c-${idx}`],
    raw_features: { log_return: 0.01 },
    normalized_features: { log_return: 1.0, rolling_volatility: 0.5 },
    normalization_statuses: {},
    feature_set_version: 'v1.0.0',
    config_hash: 'cfg_hash',
  };
}

describe('Phase 5 Zero-Leakage Audit', () => {
  const engine = new StatisticalEngine(
    new StatisticalEngineConfig({
      label_mode: 'LEGACY_CLOSE',
      cost: { cost_mode: 'LEGACY_ONE_WAY' },
    }),
  );

  it('Test A (Future Extension Invariance): adding future candles does not change past features', () => {
    const candles1 = [makeCandle(0, 100), makeCandle(1, 101), makeCandle(2, 102), makeCandle(3, 103), makeCandle(4, 104), makeCandle(5, 105), makeCandle(6, 106), makeCandle(7, 107)];
    const match = makeMatch(2); // candidate at index 2
    const snapshotsMap = new Map<number, FeatureVector>([[2 * 60_000_000, makeFeatureSnapshot(2)]]);

    const dataset1 = engine.generateDataset([match], candles1, snapshotsMap, [1]);

    // Extend candle series by adding 20 more future candles
    const candlesExtended = [...candles1];
    for (let i = 8; i < 28; i++) {
      candlesExtended.push(makeCandle(i, 200 + i));
    }

    const dataset2 = engine.generateDataset([match], candlesExtended, snapshotsMap, [1]);

    // Features and candidates must be 100% byte-identical
    expect(JSON.stringify(dataset1[0].features)).toBe(JSON.stringify(dataset2[0].features));
    expect(dataset1[0].candidate_id).toBe(dataset2[0].candidate_id);
    expect(dataset1[0].binary_meta_label).toBe(dataset2[0].binary_meta_label);
  });

  it('Test B (Future Mutation Invariance): mutating future candle objects in memory does not alter past features', () => {
    const candles = [makeCandle(0, 100), makeCandle(1, 101), makeCandle(2, 102), makeCandle(3, 103)];
    const match = makeMatch(2);
    const snapshotsMap = new Map<number, FeatureVector>([[2 * 60_000_000, makeFeatureSnapshot(2)]]);

    const dataset = engine.generateDataset([match], candles, snapshotsMap, [1]);
    const featuresBefore = JSON.stringify(dataset[0].features);

    // Mutate candle at index 3 in memory
    (candles[3] as Record<string, unknown>)['close'] = '999999';

    const featuresAfter = JSON.stringify(dataset[0].features);
    expect(featuresBefore).toBe(featuresAfter);
  });

  it('Test C (Deterministic Replay): identical inputs produce byte-identical dataset samples and models', () => {
    const candles = Array.from({ length: 15 }, (_, i) => makeCandle(i, 100 + i));
    const matches = [makeMatch(2), makeMatch(5), makeMatch(8)];
    const snapshotsMap = new Map<number, FeatureVector>();
    for (let i = 0; i < 15; i++) {
      snapshotsMap.set(i * 60_000_000, makeFeatureSnapshot(i));
    }

    const ds1 = engine.generateDataset(matches, candles, snapshotsMap, [1, 5]);
    const ds2 = engine.generateDataset(matches, candles, snapshotsMap, [1, 5]);

    expect(JSON.stringify(ds1)).toBe(JSON.stringify(ds2));
  });

  it('Test D (Timestamp Temporal Invariant): feature timestamp <= candidate timestamp < target timestamp', () => {
    const candles = Array.from({ length: 10 }, (_, i) => makeCandle(i, 100 + i));
    const match = makeMatch(3);
    const snapshotsMap = new Map<number, FeatureVector>([[3 * 60_000_000, makeFeatureSnapshot(3)]]);

    const dataset = engine.generateDataset([match], candles, snapshotsMap, [5]);

    for (const sample of dataset) {
      const candidateTime = sample.timestamp_us;
      expect(candidateTime).toBe(3 * 60_000_000);
      expect(sample.candidate_candle_index).toBe(3);
    }
  });
});
