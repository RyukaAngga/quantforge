import type { FeatureVector } from '@quantforge/feature-engine';
import type { MetaLabelCandidate, MetaDatasetExclusionReason } from '../types.js';
import { CANONICAL_FEATURE_NAMES } from './MetaFeatureBuilder.js';

export const CANONICAL_ALL_V1 = 'v1.0.0' as const;
export const CANDLE_OHLCV_STATS_V1 = 'candle-ohlcv-stats-v1.0.0' as const;
export const CANDLE_FLOW_V1 = 'candle-flow-v1.0.0' as const;
export const OHLCV_ONLY_V1 = 'ohlcv-only-v1.0.0' as const;

export type KnownFeatureSetVersion =
  | typeof CANONICAL_ALL_V1
  | typeof CANDLE_OHLCV_STATS_V1
  | typeof CANDLE_FLOW_V1
  | typeof OHLCV_ONLY_V1;

export interface FeatureSetDefinition {
  readonly version: KnownFeatureSetVersion;
  readonly active_features: readonly string[];
  readonly active_market_features: readonly string[];
  readonly strict_normalization_status: boolean;
}

const DIRECTION_AND_PATTERN_KEYS = new Set<string>([
  'direction_long',
  'direction_short',
  'pattern_length',
  'u_count',
  'd_count',
  'n_count',
  'u_ratio',
  'd_ratio',
  'n_ratio',
]);

const CANDLE_OHLCV_STATS_EXCLUDED = new Set<string>([
  'buy_volume_ratio',
  'volume_imbalance',
]);

const OHLCV_ONLY_INCLUDED = new Set<string>([
  'direction_long',
  'direction_short',
  'log_return',
  'momentum',
  'relative_body',
  'relative_lower_wick',
  'relative_range',
  'relative_upper_wick',
  'rolling_volatility',
  'volume_ratio',
]);

function makeDefinition(
  version: KnownFeatureSetVersion,
  predicate: (name: string) => boolean,
  strict_normalization_status: boolean,
): FeatureSetDefinition {
  const active_features = Object.freeze(CANONICAL_FEATURE_NAMES.filter(predicate));
  const active_market_features = Object.freeze(
    active_features.filter((f) => !DIRECTION_AND_PATTERN_KEYS.has(f)),
  );
  return Object.freeze({
    version,
    active_features,
    active_market_features,
    strict_normalization_status,
  });
}

const REGISTRY: Readonly<Record<string, FeatureSetDefinition>> = Object.freeze({
  [CANONICAL_ALL_V1]: makeDefinition(CANONICAL_ALL_V1, () => true, false),
  [CANDLE_OHLCV_STATS_V1]: makeDefinition(
    CANDLE_OHLCV_STATS_V1,
    (f) => !CANDLE_OHLCV_STATS_EXCLUDED.has(f),
    true,
  ),
  [CANDLE_FLOW_V1]: makeDefinition(CANDLE_FLOW_V1, () => true, true),
  [OHLCV_ONLY_V1]: makeDefinition(OHLCV_ONLY_V1, (f) => OHLCV_ONLY_INCLUDED.has(f), true),
});

/**
 * Resolves a feature_set_version string into its canonical ordered active feature list.
 * Throws UNSUPPORTED_FEATURE_SET_VERSION for unknown versions.
 */
export function resolveFeatureSet(version: string = CANONICAL_ALL_V1): FeatureSetDefinition {
  if (!Object.prototype.hasOwnProperty.call(REGISTRY, version)) {
    throw new Error(
      `UNSUPPORTED_FEATURE_SET_VERSION: unknown feature_set_version "${String(version)}". Supported: ${Object.keys(REGISTRY).join(', ')}`,
    );
  }
  return REGISTRY[version];
}

export interface StrictFeatureExtractionResult {
  readonly features: Record<string, number>;
  readonly is_valid: boolean;
  readonly invalid_reason: Exclude<MetaDatasetExclusionReason, null> | null;
}

/**
 * Builds an active-masked feature map WITHOUT silently coercing invalid or warmup features to 0.0.
 *
 * When `featureSet.strict_normalization_status` is true (PREREG-001 study sets):
 *  - Every active market feature MUST have `normalization_statuses[key] === 'NORMALIZED'`
 *    (when statuses map is populated) AND a finite numeric `normalized_features[key]`.
 *  - Any invalid/warmup active market feature is stored as `Number.NaN` (NEVER `0.0`) so
 *    downstream `hasValidFeatures` and `_buildStrictFeatureMatrix` unconditionally reject it.
 */
export function extractStrictActiveFeatures(
  candidate: MetaLabelCandidate,
  marketSnapshot: FeatureVector,
  featureSet: FeatureSetDefinition,
  enforceStrictStatus?: boolean,
): StrictFeatureExtractionResult {
  const strict = enforceStrictStatus ?? featureSet.strict_normalization_status;

  const direction_long = candidate.direction === 'LONG' ? 1 : 0;
  const direction_short = candidate.direction === 'SHORT' ? 1 : 0;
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

  const baseFeatures: Record<string, number> = {
    direction_long,
    direction_short,
    pattern_length: M,
    u_count,
    d_count,
    n_count,
    u_ratio,
    d_ratio,
    n_ratio,
  };

  const statuses = marketSnapshot.normalization_statuses ?? {};
  const hasAnyStatusKey = Object.keys(statuses).length > 0;
  const rawMarket = marketSnapshot.normalized_features;

  let isValid = true;
  let invalidReason: Exclude<MetaDatasetExclusionReason, null> | null = null;

  for (const key of featureSet.active_market_features) {
    const val = rawMarket[key];
    if (!strict) {
      // Legacy v1.0.0 compatibility path
      baseFeatures[key] = val !== null && val !== undefined && Number.isFinite(val) ? val : 0.0;
      continue;
    }

    const status = Object.prototype.hasOwnProperty.call(statuses, key) ? statuses[key] : undefined;
    if (hasAnyStatusKey && status !== 'NORMALIZED') {
      baseFeatures[key] = Number.NaN;
      if (isValid) {
        isValid = false;
        invalidReason = status === 'INSUFFICIENT_HISTORY' ? 'INSUFFICIENT_HISTORY' : 'INVALID_FEATURE';
      }
      continue;
    }

    if (typeof val !== 'number' || !Number.isFinite(val)) {
      baseFeatures[key] = Number.NaN;
      if (isValid) {
        isValid = false;
        invalidReason = 'INVALID_FEATURE';
      }
      continue;
    }

    baseFeatures[key] = val;
  }

  // Filter output map strictly to active_features in canonical order
  const out: Record<string, number> = {};
  for (const key of featureSet.active_features) {
    out[key] = baseFeatures[key];
  }

  return {
    features: out,
    is_valid: isValid,
    invalid_reason: invalidReason,
  };
}
