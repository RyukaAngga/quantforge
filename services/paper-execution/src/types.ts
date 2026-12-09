/**
 * QuantForge Phase 6b — @quantforge/paper-execution
 * Authoritative Type Definitions (P6-R1 through P6-R69)
 *
 * PHASE BOUNDARY:
 *  - Deterministic paper execution simulation ONLY.
 *  - ZERO live trading, ZERO exchange SDKs, ZERO private keys,
 *    ZERO third-party AI APIs, ZERO outbound network calls (P6-R68).
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { FoldManifest, TargetHorizon } from '@quantforge/statistical-engine';
import type {
  FeatureSnapshotResolver,
  ResearchSignal,
  SignalDirection,
  SignalThresholdConfig,
} from '@quantforge/signal-engine';

export type AdmissionMode = 'SINGLE_MODEL' | 'FOLD_MANIFEST_SET';

export type LatencyMode = 'ZERO_LATENCY' | 'FIXED_LATENCY' | 'UNIFORM_JITTER';

export type SlippageModelType = 'FIXED_BPS' | 'HALF_SPREAD_PLUS_VOLATILITY';

/** Internal execution lifecycle state (P6-R35, P6-R40). */
export type PositionState = 'SUBMITTED' | 'OPEN' | 'EXITING' | 'CLOSED';

export type ExecutionRequestStatus = 'FILLED' | 'EXPIRED_NO_FILL';

export type FillActionType = 'ENTRY' | 'EXIT';

export type AdmissionRejectionReason =
  | 'SIGNAL_NOT_ELIGIBLE'
  | 'INVALID_REFERENCE_PRICE'
  | 'MISSING_MODEL_ARTIFACT'
  | 'MODEL_ID_MISMATCH'
  | 'INVALID_FEATURE_SNAPSHOT_REFERENCE'
  | 'INVALID_DATASET_LINEAGE'
  | 'FEATURE_CANDLE_MISALIGNMENT'
  | 'INVALID_DATA_LINEAGE'
  | 'FOLD_VALIDITY_FOLD_MANIFEST_DIRECTION_MISMATCH'
  | 'FOLD_VALIDITY_FOLD_MANIFEST_HORIZON_MISMATCH'
  | 'FOLD_VALIDITY_NO_COVERING_FOLD'
  | 'FOLD_VALIDITY_AMBIGUOUS_OVERLAPPING_FOLD'
  | 'FOLD_VALIDITY_FOLD_NOT_EVALUATED'
  | 'FOLD_VALIDITY_MODEL_ID_MISMATCH_FOR_FOLD'
  | 'FOLD_VALIDITY_DECISION_TIMESTAMP_OUT_OF_FOLD_WINDOW';

/**
 * Canonical payload for execution_config_hash (§22b / P6-R62).
 * Includes every behavior-affecting execution parameter from §34.
 */
export interface ExecutionConfigIdentityPayload extends SignalThresholdConfig {
  readonly target_notional_usdt: number;
  readonly initial_equity_usdt: number;
  readonly interval_us: number;
  readonly latency_mode: LatencyMode;
  readonly fixed_latency_us: number;
  readonly min_latency_us: number;
  readonly max_latency_us: number;
  readonly slippage_model: SlippageModelType;
  readonly fixed_slippage_bps: number;
  readonly spread_bps: number;
  readonly volatility_multiplier: number;
  readonly volatility_window: number;
  readonly taker_fee_bps: number;
  readonly max_fill_wait_us: number;
  readonly simulation_seed: number;
}

export type ExecutionConfigOptions = Partial<ExecutionConfigIdentityPayload>;

export interface ExecutionConfig extends ExecutionConfigIdentityPayload {
  readonly execution_config_hash: string;
}

export interface PaperExecutionRequest {
  readonly execution_request_id: string;
  readonly signal_id: string;
  readonly candidate_id: string;
  readonly instrument: string;
  readonly interval: string;
  readonly direction: SignalDirection;
  readonly horizon: TargetHorizon;
  readonly decision_candle_index: number;
  readonly decision_timestamp_us: number;
  readonly latency_us: number;
  readonly sim_exec_timestamp_us: number;
  readonly timeout_bound_timestamp_us: number;
  readonly locked_volatility_sigma: number;
  readonly status: ExecutionRequestStatus;
}

export interface PaperFill {
  readonly fill_id: string;
  readonly execution_request_id: string;
  readonly signal_id: string;
  readonly position_id: string;
  readonly action: FillActionType;
  readonly direction: SignalDirection;
  readonly candle_index: number;
  readonly timestamp_us: number;
  readonly base_price: number;
  readonly fill_price: number;
  readonly slippage_rate: number;
  readonly quantity: number;
  readonly fee_usdt: number;
}

/**
 * Immutable PaperPosition DTO (§17 / P6-R34, P6-R40, P6-R49, P6-R58).
 * Terminal state: exit_candle_index === null => OPEN; non-null => CLOSED.
 */
export interface PaperPosition {
  readonly position_id: string;
  readonly signal_id: string;
  readonly candidate_id: string;
  readonly match_id: string;
  readonly pattern_id: string;

  readonly execution_request_id: string;
  readonly entry_fill_id: string;
  readonly exit_fill_id: string | null;

  readonly instrument: string;
  readonly interval: string;
  readonly direction: SignalDirection;
  readonly horizon: TargetHorizon;

  readonly entry_candle_index: number;
  readonly entry_timestamp_us: number;
  readonly entry_base_price: number;
  readonly entry_fill_price: number;

  readonly exit_candle_index: number | null;
  readonly exit_timestamp_us: number | null;
  readonly exit_base_price: number | null;
  readonly exit_fill_price: number | null;

  readonly quantity: number;
  readonly entry_fee: number;
  readonly exit_fee: number | null;

  readonly gross_pnl: number | null;
  readonly net_pnl: number | null;
  readonly net_return: number | null;

  readonly source_event_ids: readonly string[];
  readonly execution_config_hash: string;
  readonly logistic_model_id: string | null;
  readonly ridge_model_id: string | null;
}

export interface EquityObservation {
  readonly candle_index: number;
  readonly timestamp_us: number;
  readonly equity_usdt: number;
  readonly realized_net_pnl_usdt: number;
  readonly open_entry_fees_usdt: number;
  readonly unrealized_gross_pnl_usdt: number;
  readonly open_position_count: number;
  readonly periodic_return: number | null;
}

/**
 * Deterministic SimulationIdentity (§22 / P6-R44, P6-R61) for SINGLE_MODEL mode.
 * logistic_model_id and ridge_model_id are strictly required non-null strings.
 */
export interface SimulationIdentity {
  readonly dataset_identity: string;
  readonly signal_manifest_hash: string;
  readonly execution_config_hash: string;
  readonly logistic_model_id: string;
  readonly ridge_model_id: string;
  readonly simulation_seed: number;
  readonly signal_config_hash: string;
}

/**
 * Deterministic SimulationIdentity for Phase 6.1 FOLD_MANIFEST_SET multi-fold admission mode.
 * Binds fold_manifest_set_hash (canonical SHA-256 over all sorted FoldManifests).
 */
export interface FoldManifestSetSimulationIdentity {
  readonly admission_mode: 'FOLD_MANIFEST_SET';
  readonly dataset_identity: string;
  readonly signal_manifest_hash: string;
  readonly execution_config_hash: string;
  readonly fold_manifest_set_hash: string;
  readonly simulation_seed: number;
  readonly signal_config_hash: string;
}

export interface TradeMetrics {
  readonly win_rate: number | null;
  readonly profit_factor: number | null;
  readonly gross_pnl_usdt: number;
  readonly net_pnl_usdt: number;
  readonly total_fees_usdt: number;
  readonly avg_net_return_bps: number;
}

export interface TimeSeriesMetrics {
  readonly cumulative_return: number | null;
  readonly max_drawdown: number | null;
  readonly annualized_sharpe: number | null;
  readonly annualized_sortino: number | null;
}

/**
 * Deterministic SimulationResult (§24 / P6-R10, R12, R28, R32, R41, R42, R53, R67).
 * Contains ZERO wall-clock metadata.
 */
export interface SimulationResult {
  readonly admission_mode: AdmissionMode;
  readonly fold_manifest_set_hash: string | null;
  readonly simulation_identity_hash: string;
  readonly signal_manifest_hash: string;
  readonly dataset_identity: string;
  readonly execution_config_hash: string;
  readonly signal_config_hash: string;
  readonly logistic_model_id: string | null;
  readonly ridge_model_id: string | null;
  readonly simulation_seed: number;

  readonly total_signals: number;
  readonly eligible_signals: number;
  readonly rejected_signals: number;
  readonly builder_rejected_signals: number;
  readonly admission_rejected_signals: number;
  readonly admission_rejection_reasons: Readonly<Record<string, AdmissionRejectionReason>>;
  readonly executed_positions: number;
  readonly expired_execution_requests: number;
  readonly closed_positions: number;

  readonly positions: readonly PaperPosition[];
  readonly trade_metrics: TradeMetrics;
  readonly time_series_metrics: TimeSeriesMetrics;
}

/** Operational metadata strictly separated from deterministic SimulationResult (§25). */
export interface SimulationMetadata {
  readonly simulation_identity_hash: string;
  readonly simulation_result_hash: string;
  readonly created_at_us: number;
  readonly execution_duration_ms: number;
  readonly host_info?: string;
}

export interface SingleModelSimulationRunInput {
  readonly admission_mode?: 'SINGLE_MODEL';
  readonly candles: readonly CanonicalCandleEvent[];
  readonly signals: readonly ResearchSignal[];
  readonly dataset_identity: string;
  readonly signal_config_hash: string;
  readonly logistic_model_id: string;
  readonly ridge_model_id: string;
  readonly resolver?: FeatureSnapshotResolver;
}

export interface FoldManifestSetSimulationRunInput {
  readonly admission_mode: 'FOLD_MANIFEST_SET';
  readonly fold_manifests: readonly FoldManifest[];
  readonly candles: readonly CanonicalCandleEvent[];
  readonly signals: readonly ResearchSignal[];
  readonly dataset_identity: string;
  readonly signal_config_hash: string;
  readonly resolver?: FeatureSnapshotResolver;
}

export type SimulationRunInput =
  | SingleModelSimulationRunInput
  | FoldManifestSetSimulationRunInput;

export interface SimulationRunOutput {
  readonly result: Readonly<SimulationResult>;
  readonly simulation_result_hash: string;
  readonly equity_curve: readonly Readonly<EquityObservation>[];
  readonly execution_requests: readonly Readonly<PaperExecutionRequest>[];
  readonly fills: readonly Readonly<PaperFill>[];
  readonly admission_rejections: Readonly<Record<string, AdmissionRejectionReason>>;
}
