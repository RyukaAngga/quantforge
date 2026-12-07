/**
 * QuantForge Phase 5 / 5.1 — System 2 Statistical / ML Meta-Label Filter
 * Type Definitions
 *
 * PHASE BOUNDARY:
 *  - System 2 evaluates candidate evidence produced by System 1.
 *  - Pure statistical evaluation / prediction filter.
 *  - NO trade recommendations, NO BUY/SELL signals, NO order execution,
 *    NO exchange credentials.
 */

export type HypothesisDirection = 'LONG' | 'SHORT';

export type TargetHorizon = 1 | 5 | 15 | 60;

/**
 * Slippage calculation model.
 */
export type SlippageModelType = 'FIXED_BPS' | 'HALF_SPREAD_PLUS_VOLATILITY';

/**
 * D3: Cost accounting mode.
 *  - 'ROUND_TRIP'     : Default Phase 5.1 mode (entry + exit fees & slippage).
 *  - 'LEGACY_ONE_WAY' : Opt-in recorded legacy Phase 5.0 mode (single-leg 6 bps).
 */
export type CostAccountingMode = 'ROUND_TRIP' | 'LEGACY_ONE_WAY';

/**
 * D4: Label pricing mode.
 *  - 'EXECUTABLE_OPEN' : Default Phase 5.1 mode (open[i+1] -> open[i+1+H]).
 *  - 'LEGACY_CLOSE'    : Opt-in legacy Phase 5.0 mode (close[i] -> close[i+H]).
 */
export type LabelPricingMode = 'EXECUTABLE_OPEN' | 'LEGACY_CLOSE';

/**
 * R3 / E3: Exclusion reasons for MetaLabel / DatasetSample.
 * Distinguishes label-absence reasons ('MISSING_TARGET', 'DATA_GAP', 'INVALID_PRICE')
 * from feature-invalidity reasons ('WARMUP', 'INSUFFICIENT_HISTORY', 'INVALID_FEATURE', 'INCONSISTENT_VOLUME').
 */
export type MetaDatasetExclusionReason =
  | null
  | 'MISSING_TARGET'
  | 'DATA_GAP'
  | 'INVALID_PRICE'
  | 'WARMUP'
  | 'INSUFFICIENT_HISTORY'
  | 'INVALID_FEATURE'
  | 'INCONSISTENT_VOLUME';

/**
 * E2: Terminal unpredicted reason with strict priority (1..5):
 *  1. cIdx < first_val_start                            -> INITIAL_TRAIN_WINDOW
 *  2. rawFolds.length === 0                             -> NO_FOLDS
 *  3. cIdx > last_val_end                               -> AFTER_LAST_FOLD
 *  4. inside val window of SKIPPED fold                 -> FOLD_SKIPPED
 *  5. inside val window of EVALUATED fold & !validFeat  -> INVALID_FEATURES
 */
export type UnpredictedReason =
  | 'INITIAL_TRAIN_WINDOW'
  | 'NO_FOLDS'
  | 'AFTER_LAST_FOLD'
  | 'FOLD_SKIPPED'
  | 'INVALID_FEATURES';

/**
 * C7: Explicit evaluation scope tagging separating legacy in-sample vs OOS walk-forward.
 */
export type EvaluationScope = 'IN_SAMPLE_LEGACY' | 'OUT_OF_SAMPLE_WALK_FORWARD';

/**
 * Research cost configuration (D2, D3, R2, R5).
 */
export interface ResearchCostConfig {
  /** Baseline fee in bps per leg (Default: 5.0 = 0.0005) */
  fee_bps: number;
  /** Slippage model selection */
  slippage_model: SlippageModelType;
  /** D3: Accounting mode ('ROUND_TRIP' default; 'LEGACY_ONE_WAY' opt-in) */
  cost_mode?: CostAccountingMode;
  /** Fixed slippage in bps per leg (used if slippage_model is FIXED_BPS, default: 1.0) */
  fixed_slippage_bps?: number;
  /** D2: Explicit candle-level latency penalty as slippage in bps per leg (default: 0.0) */
  latency_slippage_bps?: number;
  /** Bid-ask spread in bps (used if slippage_model is HALF_SPREAD_PLUS_VOLATILITY) */
  spread_bps?: number;
  /** Alpha volatility multiplier (used if slippage_model is HALF_SPREAD_PLUS_VOLATILITY) */
  volatility_multiplier?: number;
}

/**
 * Resolved research cost configuration with all defaults materialized (R5).
 */
export interface ResolvedResearchCostConfig {
  readonly fee_bps: number;
  readonly slippage_model: SlippageModelType;
  readonly cost_mode: CostAccountingMode;
  readonly fixed_slippage_bps: number;
  readonly latency_slippage_bps: number;
  readonly spread_bps: number;
  readonly volatility_multiplier: number;
}

/**
 * R2: Shared executable round-trip net return output (reusable by Phase 6).
 */
export interface ExecutableNetReturnResult {
  readonly entry_fill_price: number;
  readonly exit_fill_price: number;
  readonly gross_return: number;
  readonly entry_fee_rate: number;
  readonly exit_fee_rate: number;
  readonly net_return_exact: number;
  readonly log_gross_return: number;
}

/**
 * Directional research hypothesis created from a PatternMatchEvent.
 */
export interface MetaLabelCandidate {
  /** Candidate identity format: `mc_${match_id}_${direction}` */
  candidate_id: string;
  /** Source PatternMatchEvent match_id */
  match_id: string;
  pattern_id: string;
  pattern: string;
  direction: HypothesisDirection;
  /** Candidate event timestamp in UTC microseconds (match_end_timestamp_us) */
  candidate_timestamp_us: number;
  /** Index i in chronological candle sequence (match_end_index) */
  candidate_candle_index: number;
  instrument: string;
  interval: string;
  /** Source candle event_ids array preserved from PatternMatchEvent */
  source_event_ids: string[];
}

/**
 * Combined feature vector at t_candidate.
 */
export interface MetaFeatureVector {
  candidate_id: string;
  timestamp_us: number;
  direction_long: 0 | 1;
  direction_short: 0 | 1;
  pattern_length: number;
  u_count: number;
  d_count: number;
  n_count: number;
  u_ratio: number;
  d_ratio: number;
  n_ratio: number;
  market_features: Record<string, number>;
  feature_map: Record<string, number>;
  feature_names: string[];
}

/**
 * Target label for Logistic (binary meta-label) and Ridge (continuous return).
 * D4: Default mode uses open[i+1] -> open[i+1+H]; legacy mode uses close[i] -> close[i+H].
 */
export interface MetaLabel {
  candidate_id: string;
  direction: HypothesisDirection;
  horizon: TargetHorizon;
  candidate_candle_index: number;
  entry_candle_index?: number;
  target_candle_index: number;
  timestamp_us: number;
  entry_timestamp_us?: number | null;
  target_timestamp_us: number | null;
  price_candidate: number;
  price_target: number | null;
  gross_return: number | null;
  total_cost: number;
  net_return: number | null;
  binary_meta_label: number | null;
  continuous_target: number | null;
  is_valid: boolean;
  label_mode?: LabelPricingMode;
  exclusion_reason?: MetaDatasetExclusionReason;
}

export interface DatasetSample {
  sample_id: string;
  candidate_id: string;
  match_id: string;
  pattern_id: string;
  instrument: string;
  interval: string;
  direction: HypothesisDirection;
  horizon: TargetHorizon;
  timestamp_us: number;
  candidate_candle_index: number;
  features: Record<string, number>;
  binary_meta_label: number | null;
  continuous_target: number | null;
  is_ml_ready: boolean;
  exclusion_reason: MetaDatasetExclusionReason;
}

export interface ValidationFold {
  fold_index: number;
  train_indices: number[];
  val_indices: number[];
  purged_indices: number[];
  embargoed_indices: number[];
}

export interface LogisticPrediction {
  candidate_id: string;
  direction: HypothesisDirection;
  horizon: TargetHorizon;
  timestamp_us: number;
  p_meta: number;
  actual_label: number | null;
  fold_index?: number;
  model_id?: string;
}

export interface RidgePrediction {
  candidate_id: string;
  direction: HypothesisDirection;
  horizon: TargetHorizon;
  timestamp_us: number;
  predicted_return: number;
  actual_return: number | null;
  fold_index?: number;
  model_id?: string;
}

export interface ClassificationMetrics {
  log_loss: number | null;
  roc_auc: number | null;
  pr_auc: number | null;
  brier_score: number | null;
  positive_rate: number | null;
  sample_count: number;
  tp: number;
  fp: number;
  tn: number;
  fn: number;
}

export interface RegressionMetrics {
  mae: number | null;
  rmse: number | null;
  r2: number | null;
  correlation: number | null;
  sign_agreement: number | null;
  sample_count: number;
}

export interface ModelLineageMetadata {
  model_id: string;
  model_id_schema_version?: string;
  model_type: 'LOGISTIC_META' | 'RIDGE_RETURN';
  model_version: string;
  dataset_identity: string;
  feature_set_version: string;
  horizon: TargetHorizon;
  direction: HypothesisDirection;
  hyperparameters: Record<string, number | string>;
  seed: number;
  training_sample_count: number;
  fold_index?: number;
  train_start_candle_index?: number;
  train_end_candle_index?: number;
  val_start_candle_index?: number;
  val_end_candle_index?: number;
  purge_candles?: number;
  label_mode?: LabelPricingMode;
  cost_mode?: CostAccountingMode;
  created_at_us: number;
}

export interface StatisticalEngineConfigOptions {
  engine_version?: string;
  cost?: Partial<ResearchCostConfig>;
  label_mode?: LabelPricingMode;
  interval_us?: number;
  supported_horizons?: TargetHorizon[];
  logistic_learning_rate?: number;
  logistic_max_iterations?: number;
  logistic_tolerance?: number;
  logistic_lambda?: number;
  ridge_lambda?: number;
  solver_seed?: number;
}

/**
 * D1 / R1: Expanding walk-forward configuration & schedule DTOs.
 */
export interface ExpandingWalkForwardConfig {
  readonly max_horizon: TargetHorizon;
  readonly min_train_candles: number;
  readonly val_window_candles: number;
  readonly min_train_samples?: number;
  readonly label_mode?: LabelPricingMode;
}

export interface ResolvedExpandingWalkForwardConfig {
  readonly max_horizon: TargetHorizon;
  readonly min_train_candles: number;
  readonly val_window_candles: number;
  readonly min_train_samples: number;
  readonly label_mode: LabelPricingMode;
}

export interface SharedFoldScheduleEntry {
  readonly fold_index: number;
  readonly val_start_candle_index: number;
  readonly val_end_candle_index: number;
}

export interface ExpandingFold {
  readonly fold_index: number;
  readonly train_indices: number[];
  readonly val_indices: number[];
  readonly purged_indices: number[];
  readonly train_start_candle_index: number;
  readonly train_end_candle_index: number;
  readonly val_start_candle_index: number;
  readonly val_end_candle_index: number;
  readonly purge_candles: number;
  readonly status: 'EVALUATED' | 'SKIPPED';
}

export interface FoldValidityWindow {
  readonly train_start_candle_index: number;
  readonly train_end_candle_index: number;
  readonly val_start_candle_index: number;
  readonly val_end_candle_index: number;
  readonly val_start_timestamp_us: number;
  readonly val_end_timestamp_us: number;
  readonly purge_candles: number;
}

export interface FoldManifestEntry {
  readonly fold_index: number;
  readonly direction: HypothesisDirection;
  readonly horizon: TargetHorizon;
  readonly status: 'EVALUATED' | 'SKIPPED';
  readonly logistic_model_id: string | null;
  readonly ridge_model_id: string | null;
  readonly window: FoldValidityWindow;
  readonly training_sample_count: number;
  readonly val_sample_count: number;
}

export interface FoldManifest {
  readonly fold_schema_version: string;
  readonly model_id_schema_version: string;
  readonly dataset_identity: string;
  readonly feature_set_version: string;
  readonly engine_config_hash: string;
  readonly label_mode: LabelPricingMode;
  readonly cost_mode: CostAccountingMode;
  readonly direction: HypothesisDirection;
  readonly horizon: TargetHorizon;
  readonly walk_forward_config: ResolvedExpandingWalkForwardConfig;
  readonly total_candles: number;
  readonly folds: readonly FoldManifestEntry[];
  readonly fold_manifest_hash: string;
}

export interface FoldModelValidityCheckInput {
  readonly direction: HypothesisDirection;
  readonly horizon: TargetHorizon;
  readonly decision_candle_index: number;
  readonly decision_timestamp_us: number;
  readonly logistic_model_id: string | null;
  readonly ridge_model_id: string | null;
}

export type FoldValidityFailureReason =
  | 'FOLD_MANIFEST_DIRECTION_MISMATCH'
  | 'FOLD_MANIFEST_HORIZON_MISMATCH'
  | 'NO_COVERING_FOLD'
  | 'AMBIGUOUS_OVERLAPPING_FOLD'
  | 'FOLD_NOT_EVALUATED'
  | 'MODEL_ID_MISMATCH_FOR_FOLD'
  | 'DECISION_TIMESTAMP_OUT_OF_FOLD_WINDOW';

export interface FoldValidityResult {
  readonly valid: boolean;
  readonly fold_index: number | null;
  readonly reason: FoldValidityFailureReason | null;
}

export interface FoldModelValidityVerifier {
  verify(input: FoldModelValidityCheckInput): FoldValidityResult;
}

export interface GenerateDatasetOptions {
  readonly feature_set_version?: string;
  readonly strict_feature_validity?: boolean;
}

export interface EvaluatedFoldResult extends ExpandingFold {
  readonly n_predictions: number;
  readonly n_labeled: number;
  readonly classification_metrics: ClassificationMetrics;
  readonly regression_metrics: RegressionMetrics;
  readonly logistic_weights: { beta0: number; beta: number[] } | null;
  readonly ridge_weights: { beta0: number; beta: number[] } | null;
  readonly logistic_lineage: ModelLineageMetadata | null;
  readonly ridge_lineage: ModelLineageMetadata | null;
  readonly train_p_meta_q90?: number | null;
}

export interface ExpandingWalkForwardResult {
  readonly evaluation_scope: 'OUT_OF_SAMPLE_WALK_FORWARD';
  readonly direction: HypothesisDirection;
  readonly horizon: TargetHorizon;
  readonly dataset_identity: string;
  readonly fold_count: number;
  readonly evaluated_fold_count: number;
  readonly manifest: FoldManifest;
  readonly folds: readonly EvaluatedFoldResult[];
  readonly logistic_predictions: readonly (LogisticPrediction & {
    readonly fold_index: number;
    readonly model_id: string;
  })[];
  readonly ridge_predictions: readonly (RidgePrediction & {
    readonly fold_index: number;
    readonly model_id: string;
  })[];
  readonly unpredicted_candidate_ids: readonly string[];
  readonly unpredicted_reasons: Readonly<Record<string, UnpredictedReason>>;
  readonly classification_metrics: ClassificationMetrics;
  readonly regression_metrics: RegressionMetrics;
}
