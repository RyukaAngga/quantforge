import type { FeatureVector } from '@quantforge/feature-engine';
import type { MetaLabelCandidate, MetaFeatureVector } from '../types.js';

/**
 * P12 — Immutable Canonical Feature Names Ordering.
 * The model input matrix X MUST ALWAYS be constructed according to this exact ordering,
 * NEVER according to JavaScript object property iteration order.
 */
export const CANONICAL_FEATURE_NAMES: readonly string[] = [
  'direction_long',
  'direction_short',
  'pattern_length',
  'u_count',
  'd_count',
  'n_count',
  'u_ratio',
  'd_ratio',
  'n_ratio',
  // Phase 3 Market Features (alphabetically sorted keys matching Phase 3 definitions)
  'average_trade_size',
  'buy_volume_ratio',
  'log_return',
  'momentum',
  'relative_body',
  'relative_lower_wick',
  'relative_range',
  'relative_upper_wick',
  'rolling_volatility',
  'trade_count',
  'volume_imbalance',
  'volume_ratio',
  'vwap',
  'vwap_deviation',
] as const;

/**
 * MetaFeatureBuilder — Phase 5 System 2 Feature Assembly Engine.
 *
 * CONTRACT:
 *  - P1: Non-ordinal Direction Encoding (direction_long: 0|1, direction_short: 0|1).
 *  - Pattern features: length, counts, ratios (no ordinal pattern string IDs).
 *  - P8: Phase 3 Market features: reuses normalized feature vector snapshot at t_candidate.
 *  - P12: Strict canonical feature ordering enforced for matrix construction.
 *  - Zero Leakage: Features use data at or before t_candidate only.
 */
export class MetaFeatureBuilder {
  /**
   * Combines a MetaLabelCandidate with its corresponding Phase 3 FeatureVector at t_candidate.
   */
  buildMetaFeatures(
    candidate: MetaLabelCandidate,
    marketSnapshot: FeatureVector,
  ): MetaFeatureVector {
    // P1: Non-ordinal Direction Encoding
    const direction_long: 0 | 1 = candidate.direction === 'LONG' ? 1 : 0;
    const direction_short: 0 | 1 = candidate.direction === 'SHORT' ? 1 : 0;

    // Pattern-derived non-ordinal features
    const pat = candidate.pattern;
    const M = pat.length;
    let u_count = 0;
    let d_count = 0;
    let n_count = 0;

    for (const ch of pat) {
      if (ch === 'U') u_count++;
      else if (ch === 'D') d_count++;
      else if (ch === 'N') n_count++;
    }

    const u_ratio = M > 0 ? u_count / M : 0;
    const d_ratio = M > 0 ? d_count / M : 0;
    const n_ratio = M > 0 ? n_count / M : 0;

    // Extract Phase 3 normalized market features (substituting 0.0 for null/non-normalized)
    const rawMarket = marketSnapshot.normalized_features;
    const market_features: Record<string, number> = {};

    const marketKeys = [
      'average_trade_size',
      'buy_volume_ratio',
      'log_return',
      'momentum',
      'relative_body',
      'relative_lower_wick',
      'relative_range',
      'relative_upper_wick',
      'rolling_volatility',
      'trade_count',
      'volume_imbalance',
      'volume_ratio',
      'vwap',
      'vwap_deviation',
    ];

    for (const key of marketKeys) {
      const val = rawMarket[key];
      market_features[key] = val !== null && val !== undefined && isFinite(val) ? val : 0.0;
    }

    // Build complete feature map
    const feature_map: Record<string, number> = {
      direction_long,
      direction_short,
      pattern_length: M,
      u_count,
      d_count,
      n_count,
      u_ratio,
      d_ratio,
      n_ratio,
      ...market_features,
    };

    return {
      candidate_id: candidate.candidate_id,
      timestamp_us: candidate.candidate_timestamp_us,
      direction_long,
      direction_short,
      pattern_length: M,
      u_count,
      d_count,
      n_count,
      u_ratio,
      d_ratio,
      n_ratio,
      market_features,
      feature_map,
      feature_names: [...CANONICAL_FEATURE_NAMES],
    };
  }

  /**
   * P12 — Matrix Construction Helper.
   * Converts array of MetaFeatureVectors into a 2D float64 matrix X [N x P]
   * adhering strictly to CANONICAL_FEATURE_NAMES ordering.
   */
  static toFeatureMatrix(vectors: MetaFeatureVector[]): number[][] {
    const N = vectors.length;
    const P = CANONICAL_FEATURE_NAMES.length;
    const matrix: number[][] = new Array(N);

    for (let i = 0; i < N; i++) {
      const vec = vectors[i];
      const row = new Array<number>(P);
      for (let j = 0; j < P; j++) {
        const featureName = CANONICAL_FEATURE_NAMES[j];
        const val = vec.feature_map[featureName];
        row[j] = val !== undefined && isFinite(val) ? val : 0.0;
      }
      matrix[i] = row;
    }

    return matrix;
  }
}
