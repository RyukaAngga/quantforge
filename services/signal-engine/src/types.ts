/**
 * QuantForge Phase 6a — @quantforge/signal-engine
 * Authoritative Type Definitions
 *
 * Contract reference: phase_6_implementation_plan.md v2.14 (P6-R1 through P6-R68)
 *
 * PHASE BOUNDARY:
 *  - Signal Engine constructs typed, deeply immutable ResearchSignal records
 *    from System 1 + System 2 evidence.
 *  - ZERO live exchange SDKs, ZERO order execution, ZERO private keys,
 *    ZERO third-party AI APIs, ZERO REST/DB calls in hot path.
 */

import type {
  TargetHorizon,
  MetaLabelCandidate,
  LogisticPrediction,
  RidgePrediction,
} from '@quantforge/statistical-engine';

export type SignalDirection = 'LONG_HYPOTHESIS' | 'SHORT_HYPOTHESIS';

export type SignalStatus = 'ELIGIBLE' | 'REJECTED';

export type SignalRejectionReason =
  | 'P_META_BELOW_THRESHOLD'
  | 'PREDICTED_RETURN_BELOW_MIN'
  | 'INVALID_MODEL_OUTPUT'
  | 'INVALID_REFERENCE_PRICE'
  | 'INVALID_DATA_LINEAGE'
  | 'FEATURE_SNAPSHOT_STALE'
  | 'INVALID_FEATURE_SNAPSHOT_REFERENCE'
  | 'INVALID_DATASET_LINEAGE'
  | 'FEATURE_CANDLE_MISALIGNMENT'
  | 'MISSING_MODEL_ARTIFACT'
  | 'MISSING_PREDICTION';

/**
 * Shared signal threshold fields validated authoritatively in SignalEngineConfig
 * and consumed by ExecutionConfig (M2 -> M3b dependency).
 */
export interface SignalThresholdConfig {
  readonly p_meta_threshold: number;
  readonly min_predicted_return: number;
  readonly max_stale_tolerance_us: number;
}

export interface SignalEngineConfigOptions {
  readonly p_meta_threshold?: number;
  readonly min_predicted_return?: number;
  readonly max_stale_tolerance_us?: number;
  readonly engine_version?: string;
}

export interface SignalEngineConfig extends SignalThresholdConfig {
  readonly engine_version: string;
  readonly signal_config_hash: string;
}

/**
 * Canonical hash payload for ResearchSignal.signal_id (P6-R19, P6-R25).
 * Nullable model IDs match ResearchSignal.
 */
export interface SignalIdentityPayload {
  readonly candidate_id: string;
  readonly horizon: TargetHorizon;
  readonly direction: SignalDirection;
  readonly logistic_model_id: string | null;
  readonly ridge_model_id: string | null;
  readonly signal_config_hash: string;
}

/**
 * Authoritative FeatureSnapshotIdentity metadata artifact (P6-R48, P6-R57).
 */
export interface FeatureSnapshotIdentity {
  readonly feature_snapshot_id: string;
  readonly feature_set_version: string;
  readonly dataset_identity: string;
  readonly instrument: string;
  readonly interval: string;
  readonly candle_index: number;
  readonly timestamp_us: number;
}

/**
 * Authoritative feature snapshot resolver interface (P6-R63).
 * Injected at construction time; must NOT execute REST or database calls in deterministic hot paths.
 */
export interface FeatureSnapshotResolver {
  /**
   * Resolves a feature_snapshot_id to its authoritative FeatureSnapshotIdentity.
   * Returns null on unknown ID (caller must reject with INVALID_FEATURE_SNAPSHOT_REFERENCE).
   */
  resolve(feature_snapshot_id: string): FeatureSnapshotIdentity | null;
}

/**
 * Deeply immutable ResearchSignal contract (P6-R19, R20, R25, R48, R54, R57, R58).
 */
export interface ResearchSignal {
  readonly signal_id: string;
  readonly candidate_id: string;
  readonly match_id: string;
  readonly pattern_id: string;

  readonly instrument: string;
  readonly interval: string;
  readonly direction: SignalDirection;
  readonly horizon: TargetHorizon;

  readonly decision_timestamp_us: number;
  readonly decision_candle_index: number;

  readonly feature_snapshot_id: string;
  readonly feature_set_version: string;
  readonly feature_snapshot_candle_index: number;
  readonly feature_snapshot_timestamp_us: number;

  /** Reference price at decision time: P_close[decision_candle_index] (P6-R20) */
  readonly reference_price: number;

  readonly p_meta: number | null;
  readonly predicted_return: number | null;

  readonly logistic_model_id: string | null;
  readonly ridge_model_id: string | null;

  readonly status: SignalStatus;
  readonly rejection_reason: SignalRejectionReason | null;

  readonly signal_config_hash: string;
  readonly engine_version: string;

  /** Deep immutability: readonly array with defensive copying (P6-R58) */
  readonly source_event_ids: readonly string[];
}

/**
 * Typed input contract for building a ResearchSignal from System 1 + System 2 evidence.
 */
export interface SignalBuildInput {
  readonly candidate: MetaLabelCandidate;
  readonly horizon: TargetHorizon;
  readonly feature_snapshot: FeatureSnapshotIdentity;
  readonly reference_price: number;
  readonly logistic_prediction: LogisticPrediction | null;
  readonly ridge_prediction: RidgePrediction | null;
  readonly logistic_model_id: string | null;
  readonly ridge_model_id: string | null;
}
