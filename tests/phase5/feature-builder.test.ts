import { describe, it, expect } from 'vitest';
import {
  MetaFeatureBuilder,
  CANONICAL_FEATURE_NAMES,
} from '../../services/statistical-engine/src/features/MetaFeatureBuilder.js';
import type { MetaLabelCandidate } from '../../services/statistical-engine/src/types.js';
import type { FeatureVector } from '../../services/feature-engine/src/types.js';

function makeMockCandidate(direction: 'LONG' | 'SHORT' = 'LONG', pattern = 'UDUN'): MetaLabelCandidate {
  return {
    candidate_id: `mc_123_${direction}`,
    match_id: 'pm_123',
    pattern_id: 'pat_sha256',
    pattern,
    direction,
    candidate_timestamp_us: 1200000,
    candidate_candle_index: 20,
    instrument: 'BTC/USDT',
    interval: '1m',
    source_event_ids: ['c-17', 'c-18', 'c-19', 'c-20'],
  };
}

function makeMockMarketSnapshot(): FeatureVector {
  return {
    feature_vector_id: 'fv_123',
    timestamp_us: 1200000,
    instrument: 'BTC/USDT',
    interval: '1m',
    source_event_ids: ['c-20'],
    raw_features: {
      log_return: 0.005,
      relative_range: 0.01,
      relative_body: 0.008,
      relative_upper_wick: 0.001,
      relative_lower_wick: 0.001,
      volume_ratio: 1.5,
      rolling_volatility: 0.002,
      momentum: 0.012,
      trade_count: 500,
      buy_volume_ratio: 0.6,
      volume_imbalance: 0.2,
      average_trade_size: 2.5,
      vwap: 50000.0,
      vwap_deviation: 0.0005,
    },
    normalized_features: {
      log_return: 1.2,
      relative_range: 0.8,
      relative_body: 0.9,
      relative_upper_wick: 0.1,
      relative_lower_wick: 0.1,
      volume_ratio: 1.1,
      rolling_volatility: 0.5,
      momentum: 1.4,
      trade_count: 0.3,
      buy_volume_ratio: 0.7,
      volume_imbalance: 0.4,
      average_trade_size: 0.2,
      vwap: 0.1,
      vwap_deviation: 0.05,
    },
    normalization_statuses: {},
    feature_set_version: 'v1.0.0',
    config_hash: 'cfg_hash',
  };
}

describe('MetaFeatureBuilder — Feature Assembly & P1/P8/P12 Compliance', () => {
  const builder = new MetaFeatureBuilder();

  it('encodes P1 non-ordinal direction features for LONG', () => {
    const candidate = makeMockCandidate('LONG');
    const snapshot = makeMockMarketSnapshot();
    const vec = builder.buildMetaFeatures(candidate, snapshot);

    expect(vec.direction_long).toBe(1);
    expect(vec.direction_short).toBe(0);
    expect(vec.feature_map['direction_long']).toBe(1);
    expect(vec.feature_map['direction_short']).toBe(0);
  });

  it('encodes P1 non-ordinal direction features for SHORT', () => {
    const candidate = makeMockCandidate('SHORT');
    const snapshot = makeMockMarketSnapshot();
    const vec = builder.buildMetaFeatures(candidate, snapshot);

    expect(vec.direction_long).toBe(0);
    expect(vec.direction_short).toBe(1);
    expect(vec.feature_map['direction_long']).toBe(0);
    expect(vec.feature_map['direction_short']).toBe(1);
  });

  it('computes pattern counts and ratios correctly (UDUN)', () => {
    const candidate = makeMockCandidate('LONG', 'UDUN'); // U=2, D=1, N=1, M=4
    const snapshot = makeMockMarketSnapshot();
    const vec = builder.buildMetaFeatures(candidate, snapshot);

    expect(vec.pattern_length).toBe(4);
    expect(vec.u_count).toBe(2);
    expect(vec.d_count).toBe(1);
    expect(vec.n_count).toBe(1);
    expect(vec.u_ratio).toBeCloseTo(0.5, 10);
    expect(vec.d_ratio).toBeCloseTo(0.25, 10);
    expect(vec.n_ratio).toBeCloseTo(0.25, 10);
  });

  it('reconciles P8 Phase 3 market feature keys accurately', () => {
    const candidate = makeMockCandidate('LONG');
    const snapshot = makeMockMarketSnapshot();
    const vec = builder.buildMetaFeatures(candidate, snapshot);

    expect(vec.market_features['log_return']).toBe(1.2);
    expect(vec.market_features['rolling_volatility']).toBe(0.5);
    expect(vec.market_features['vwap_deviation']).toBe(0.05);
    expect(vec.market_features['volume_imbalance']).toBe(0.4);
  });

  it('enforces P12 CANONICAL_FEATURE_NAMES ordering in matrix conversion', () => {
    const candidate1 = makeMockCandidate('LONG');
    const candidate2 = makeMockCandidate('SHORT');
    const snapshot = makeMockMarketSnapshot();

    const vec1 = builder.buildMetaFeatures(candidate1, snapshot);
    const vec2 = builder.buildMetaFeatures(candidate2, snapshot);

    const matrix = MetaFeatureBuilder.toFeatureMatrix([vec1, vec2]);

    expect(matrix).toHaveLength(2);
    expect(matrix[0]).toHaveLength(CANONICAL_FEATURE_NAMES.length);
    expect(matrix[1]).toHaveLength(CANONICAL_FEATURE_NAMES.length);

    // First two columns are direction_long, direction_short
    expect(matrix[0][0]).toBe(1); // LONG: direction_long = 1
    expect(matrix[0][1]).toBe(0); // LONG: direction_short = 0
    expect(matrix[1][0]).toBe(0); // SHORT: direction_long = 0
    expect(matrix[1][1]).toBe(1); // SHORT: direction_short = 1
  });

  it('substitutes 0.0 for missing/undefined/non-finite feature values safely', () => {
    const candidate = makeMockCandidate('LONG');
    const snapshot = makeMockMarketSnapshot();
    delete (snapshot.normalized_features as Record<string, number | null>)['vwap_deviation'];

    const vec = builder.buildMetaFeatures(candidate, snapshot);
    expect(vec.market_features['vwap_deviation']).toBe(0.0);

    const matrix = MetaFeatureBuilder.toFeatureMatrix([vec]);
    expect(isFinite(matrix[0][CANONICAL_FEATURE_NAMES.indexOf('vwap_deviation')])).toBe(true);
  });
});
