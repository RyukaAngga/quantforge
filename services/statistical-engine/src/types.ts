/**
 * QuantForge Phase 5 — System 2 Statistical / ML Meta-Label Filter
 * Type Definitions
 *
 * Frozen contract: phase_5_implementation_plan.md
 *
 * PHASE BOUNDARY:
 *  - System 2 evaluates candidate evidence produced by System 1.
 *  - Pure statistical evaluation / prediction filter.
 *  - NO trade recommendations, NO BUY/SELL signals, NO order execution,
 *    NO risk management, NO position sizing, NO exchange credentials.
 */

export type HypothesisDirection = 'LONG' | 'SHORT';

export type TargetHorizon = 1 | 5 | 15 | 60;

/**
 * Slippage calculation model.
 */
export type SlippageModelType = 'FIXED_BPS' | 'HALF_SPREAD_PLUS_VOLATILITY';

/**
 * Research cost configuration.
 */
export interface ResearchCostConfig {
  /** Baseline fee in bps (Default: 5.0 = 0.0005) */
  fee_bps: number;
  /** Slippage model selection */
  slippage_model: SlippageModelType;
  /** Fixed slippage in bps (used if slippage_model is FIXED_BPS, default: 1.0) */
  fixed_slippage_bps?: number;
  /** Bid-ask spread in bps (used if slippage_model is HALF_SPREAD_PLUS_VOLATILITY) */
  spread_bps?: number;
  /** Alpha volatility multiplier (used if slippage_model is HALF_SPREAD_PLUS_VOLATILITY) */
  volatility_multiplier?: number;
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
 * Reconciles P1 (non-ordinal direction encoding), P8 (Phase 3 feature keys), and P12 (canonical ordering).
 */
export interface MetaFeatureVector {
  candidate_id: string;
  timestamp_us: number;             // t_candidate
  // P1: Non-ordinal Direction Encoding (0 | 1)
  direction_long: 0 | 1;            // 1 for LONG, 0 for SHORT
  direction_short: 0 | 1;           // 1 for SHORT, 0 for LONG
  // Pattern-derived features (strictly non-ordinal)
  pattern_length: number;
  u_count: number;
  d_count: number;
  n_count: number;
  u_ratio: number;
  d_ratio: number;
  n_ratio: number;
  // P8: Phase 3 Market-derived features (exact Phase 3 string keys)
  market_features: Record<string, number>;
  // Combined feature map
  feature_map: Record<string, number>;
  // P12: Immutable canonical feature names ordering array for model matrix construction
  feature_names: string[];
}

/**
 * Target label for Logistic (binary meta-label) and Ridge (continuous return).
 * Reconciles P2 (candle-index offset i+H).
 */
export interface MetaLabel {
  candidate_id: string;
  direction: HypothesisDirection;
  horizon: TargetHorizon;
  candidate_candle_index: number;   // Index i
  target_candle_index: number;      // Index i + H (offset by H candles)
  timestamp_us: number;             // t_candidate (timestamp at index i)
  target_timestamp_us: number | null; // timestamp at index i + H (null if i + H >= candle count)
  price_candidate: number;          // P_close[i]
  price_target: number | null;      // P_close[i + H] (null if i + H >= candle count)
  gross_return: number | null;      // R_gross_LONG or R_gross_SHORT
  total_cost: number;               // C = C_fee + C_slippage
  net_return: number | null;        // R_net = R_gross - C
  binary_meta_label: number | null; // M = 1 if R_net > 0 else 0 (null if future unavailable)
  continuous_target: number | null; // y(t,H) = R_gross (null if future unavailable)
  is_valid: boolean;                // False if target index extends past finalized dataset
}

export interface DatasetSample {
  sample_id: string;                // `ms_${candidate_id}_H${horizon}`
  candidate_id: string;
  match_id: string;                 // Source PatternMatchEvent match_id for shared-source dependency grouping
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
  exclusion_reason: string | null;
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
  p_meta: number;                   // Probability in [0, 1]
  actual_label: number | null;
}

export interface RidgePrediction {
  candidate_id: string;
  direction: HypothesisDirection;
  horizon: TargetHorizon;
  timestamp_us: number;
  predicted_return: number;        // Continuous predicted return
  actual_return: number | null;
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

/**
 * Model Lineage Metadata with explicit seed.
 */
export interface ModelLineageMetadata {
  model_id: string;                 // Deterministic SHA-256 hash
  model_type: 'LOGISTIC_META' | 'RIDGE_RETURN';
  model_version: string;
  dataset_identity: string;
  feature_set_version: string;
  horizon: TargetHorizon;
  direction: HypothesisDirection;
  hyperparameters: Record<string, number | string>;
  seed: number;                     // Explicit random/solver seed field
  training_sample_count: number;
  created_at_us: number;            // Operational metadata only (excluded from model_id hash)
}

export interface StatisticalEngineConfigOptions {
  engine_version?: string;
  cost?: Partial<ResearchCostConfig>;
  supported_horizons?: TargetHorizon[];
  logistic_learning_rate?: number;
  logistic_max_iterations?: number;
  logistic_tolerance?: number;
  logistic_lambda?: number;
  ridge_lambda?: number;
  solver_seed?: number;
}
