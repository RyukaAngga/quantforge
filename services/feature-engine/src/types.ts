import { EventTimestamps, CanonicalCandleEvent, CanonicalTradeEvent } from '@quantforge/event-schema';

/**
 * Normalization lifecycle status for an individual feature.
 * - NORMALIZED: Feature was normalized using valid past-only statistics over window W.
 * - INSUFFICIENT_HISTORY: Historical observations in [t-W, t-1] < W (warm-up phase); value set to 0.0.
 * - INVALID_INPUT: Raw feature calculation resulted in null, NaN, or non-computable state.
 */
export type NormalizationStatus = 'NORMALIZED' | 'INSUFFICIENT_HISTORY' | 'INVALID_INPUT';

/**
 * Dataset chronological partition type.
 */
export type DatasetSplitType = 'TRAIN' | 'VALIDATION' | 'TEST';

/**
 * Reason an observation is excluded from ML model training/evaluation.
 * - null: Observation is ML-ready.
 * - WARMUP / INSUFFICIENT_HISTORY: Historical window before t is insufficient (< W observations).
 * - PURGED: Target information interval overlaps evaluation period.
 * - EMBARGOED: Falls within the post-split embargo buffer window E = H.
 * - MISSING_TARGET: Forward horizon t + H extends past available finalized data.
 * - INCONSISTENT_VOLUME: Buy + Sell volume exceeds Base volume by more than float64 precision tolerance.
 * - INVALID_FEATURE: One or more critical features could not be calculated.
 */
export type DatasetExclusionReason =
  | null
  | 'WARMUP'
  | 'PURGED'
  | 'EMBARGOED'
  | 'INSUFFICIENT_HISTORY'
  | 'MISSING_TARGET'
  | 'INCONSISTENT_VOLUME'
  | 'INVALID_FEATURE';

/**
 * Versioned, lineage-traced feature vector at a specific closed candle timestamp.
 */
export interface FeatureVector {
  feature_set_id: string;
  provider: string;
  instrument: string;
  interval: string;
  timestamp_us: number; // Canonical finalized_candle.event_time (= candle.end_time)
  timestamps: EventTimestamps;
  source_event_ids: string[];
  feature_set_version: string;
  config_hash: string;
  raw_features: Record<string, number | null>;
  normalized_features: Record<string, number | null>;
  normalization_statuses: Record<string, NormalizationStatus>;
}

/**
 * A tabular row in a generated ML-ready research dataset.
 */
export interface DatasetRow {
  row_index: number;
  timestamp_us: number;
  features: Record<string, number>; // Valid normalized numbers only
  target_continuous: number | null; // Forward log return y_{t, H}
  target_class: number | null;      // 3-class directional target L_{t, H} (-1, 0, +1, or null)
  split_type: DatasetSplitType;
  exclusion_reason: DatasetExclusionReason;
  is_ml_ready: boolean;             // Exactly true iff exclusion_reason === null
}

/**
 * Lineage and partition metadata for a serialized dataset.
 */
export interface DatasetMetadata {
  dataset_id: string;
  dataset_identity: string; // Deterministic SHA-256 hash (excludes wall-clock / created_at_us)
  source_data_version: string;
  feature_set_version: string;
  feature_config_hash: string;
  normalizer_config_hash: string;
  label_config_hash: string;
  provider: string;
  instrument: string;
  interval: string;
  horizon: number;
  threshold_multiplier: number;
  total_rows: number;
  ml_ready_rows: number;
  train_rows: number;
  validation_rows: number;
  test_rows: number;
  purged_rows: number;
  embargoed_rows: number;
  insufficient_history_rows: number;
  missing_target_rows: number;
  inconsistent_volume_rows: number;
  invalid_feature_rows: number;
  created_at_us: number; // Operational creation timestamp
}

/**
 * Complete serialized dataset container.
 */
export interface DatasetExport {
  metadata: DatasetMetadata;
  rows: DatasetRow[];
}

/**
 * Raw OHLCV feature values.
 */
export interface OHLCVFeatures {
  log_return: number | null;
  relative_range: number | null;
  relative_body: number | null;
  relative_upper_wick: number | null;
  relative_lower_wick: number | null;
  volume_ratio: number | null;
  rolling_volatility: number | null;
  momentum: number | null;
}

/**
 * Raw Trade-level feature values.
 */
export interface TradeFeatures {
  trade_count: number | null;
  buy_volume_ratio: number | null;
  volume_imbalance: number | null;
  average_trade_size: number | null;
  vwap: number | null;
  vwap_deviation: number | null;
  is_volume_consistent: boolean;
}

/**
 * Combined raw feature set.
 */
export interface RawFeatureSet extends OHLCVFeatures, Omit<TradeFeatures, 'is_volume_consistent'> {
  is_volume_consistent: boolean;
}

/**
 * Normalized feature collection with statuses.
 */
export interface NormalizedFeatureSet {
  values: Record<string, number | null>;
  statuses: Record<string, NormalizationStatus>;
}

/**
 * Forward regression and classification targets.
 */
export interface TargetLabels {
  target_continuous: number | null;
  target_class: number | null;
  classification_volatility_past: number | null;
}

/**
 * Configuration for OHLCV feature extraction.
 */
export interface OHLCVConfig {
  volatility_window: number;   // K = 20 (sample standard deviation)
  momentum_window: number;     // K = 10
  volume_ratio_window: number; // K = 20
}

/**
 * Configuration for Past-Only Z-Score normalization.
 */
export interface NormalizerConfig {
  window: number;     // W = 1440
  clip_min: number;   // -3.0
  clip_max: number;   // +3.0
  epsilon: number;    // 1e-8
}

/**
 * Configuration for target label calculation.
 */
export interface LabelConfig {
  horizon: number;                          // H = 5 (default)
  classification_volatility_window: number; // K = 20 (past-only)
  threshold_multiplier: number;             // k = 0.5
  supported_horizons: number[];             // [1, 5, 15, 60]
}

/**
 * Configuration for dataset partitioning and purging/embargo.
 */
export interface SplitConfig {
  train_ratio: number;      // 0.70
  validation_ratio: number; // 0.15
  test_ratio: number;       // 0.15
  embargo_bars: number;     // E = H
}

/**
 * Complete FeatureEngine configuration parameters.
 */
export interface FeatureEngineConfigOptions {
  feature_set_version?: string;
  source_data_version?: string;
  ohlcv?: Partial<OHLCVConfig>;
  normalizer?: Partial<NormalizerConfig>;
  label?: Partial<LabelConfig>;
  split?: Partial<SplitConfig>;
}

/**
 * Context bundle for processing a bar through the pipeline.
 */
export interface CandleFeatureContext {
  candle: CanonicalCandleEvent;
  trades?: CanonicalTradeEvent[];
}
