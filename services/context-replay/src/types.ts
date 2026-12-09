/**
 * QuantForge Phase 9 — @quantforge/context-replay
 * Authoritative Type Definitions for Historical Context Replay, Realistic Availability
 * Lag Policy, Multi-Timeframe Resampling, Event Study, and Controlled Walk-Forward Ablation.
 *
 * PHASE BOUNDARY:
 *  - 100% local, offline-capable, strictly causal, deterministic bit-identical replay.
 *  - ZERO live trading, ZERO exchange credentials, ZERO third-party AI APIs,
 *    ZERO wall-clock calls, ZERO non-deterministic PRNG, ZERO modifications to
 *    any of the 29 protected baseline roots of phase8-accepted.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type {
  ContextAssetClass,
  ContextCategory,
  RawContextItem,
} from '@quantforge/context-intelligence';
import type {
  ContextFusedSnapshot,
  ContextSanitizationStats,
} from '@quantforge/context-fusion';

export type SupportedReplayTimeframe = '15m' | '1h' | '4h';

export const REPLAY_TIMEFRAME_US: Readonly<Record<SupportedReplayTimeframe, number>> = Object.freeze({
  '15m': 15 * 60 * 1_000_000,
  '1h': 60 * 60 * 1_000_000,
  '4h': 4 * 60 * 60 * 1_000_000,
});

/**
 * Realistic availability lag policy preventing historical news archives from appearing
 * faster in replay than they could realistically be ingested in live operation.
 */
export interface AvailabilityLagPolicy {
  /** Minimum lag (us) added after published_timestamp_us for non-calendar news/RSS (default: 300s = 5m). */
  readonly min_news_lag_us: number;
  /** Minimum lag (us) added after published_timestamp_us for structured economic calendar items (default: 15s). */
  readonly min_calendar_lag_us: number;
  /** When true, enforces effective_avail = max(raw_avail, published + min_lag). */
  readonly enforce_minimum_lag: boolean;
  /** Additional uniform latency stress offset (us) applied on top of effective_avail (default: 0). */
  readonly extra_stress_lag_us: number;
}

export interface ReplayConfigPayload {
  readonly lag_policy: Readonly<AvailabilityLagPolicy>;
  /** Causal safety margin subtracted from candle.end_time (default: 0 us). */
  readonly decision_safety_margin_us: number;
  /** Latency stress sweep points in seconds (default: [0, 120, 300, 900]). */
  readonly lag_sweep_seconds: readonly number[];
  /** Event-study forward horizons in bars (default: [1, 4, 12, 24]). */
  readonly event_study_horizons: readonly number[];
  /** Pre-event lookback bars for pre-event drift / pricing-in diagnostic (default: 4). */
  readonly event_study_pre_bars: number;
  /** Minimum absolute asset_sentiment or shock to qualify as a study catalyst event (default: 0.15). */
  readonly event_study_min_signal_strength: number;
}

export interface ReplayConfigOptions {
  readonly lag_policy?: Partial<AvailabilityLagPolicy>;
  readonly decision_safety_margin_us?: number;
  readonly lag_sweep_seconds?: readonly number[];
  readonly event_study_horizons?: readonly number[];
  readonly event_study_pre_bars?: number;
  readonly event_study_min_signal_strength?: number;
}

export interface ReplayConfig extends ReplayConfigPayload {
  readonly replay_config_hash: string;
}

export interface LagAdjustedContextBatch {
  readonly items: readonly Readonly<RawContextItem>[];
  readonly total_input_items: number;
  readonly lag_padded_items_count: number;
  readonly already_lagged_items_count: number;
  readonly calendar_items_count: number;
  readonly news_items_count: number;
  readonly min_applied_lag_us: number;
  readonly max_applied_lag_us: number;
}

export interface ResampleResult {
  readonly target_timeframe: SupportedReplayTimeframe;
  readonly target_interval_us: number;
  readonly source_candle_count: number;
  readonly output_candle_count: number;
  readonly dropped_incomplete_buckets: number;
  readonly full_buckets: number;
  readonly completeness_ratio: number;
  readonly candles: readonly Readonly<CanonicalCandleEvent>[];
}

export interface ReplayCausalityAudit {
  readonly total_bars_replayed: number;
  readonly total_input_context_items: number;
  readonly lag_padded_items_count: number;
  readonly already_lagged_items_count: number;
  readonly future_items_excluded_count: number;
  readonly max_observed_event_age_violation_us: number;
  readonly causality_verified: boolean;
  readonly sanitization_stats: Readonly<ContextSanitizationStats>;
}

export interface HistoricalContextReplayOutput {
  readonly dataset_identity: string;
  readonly instrument: string;
  readonly interval: string;
  readonly target_asset: ContextAssetClass;
  readonly replay_config_hash: string;
  readonly fusion_config_hash: string;
  readonly candles: readonly Readonly<CanonicalCandleEvent>[];
  readonly adjusted_items: readonly Readonly<RawContextItem>[];
  readonly snapshots: readonly Readonly<ContextFusedSnapshot>[];
  readonly audit: Readonly<ReplayCausalityAudit>;
  readonly replay_hash: string;
}

export interface EventStudyHorizonStats {
  readonly horizon_bars: number;
  readonly sample_count: number;
  readonly mean_raw_return_bps: number | null;
  readonly mean_signed_return_bps: number | null;
  readonly directional_hit_rate: number | null;
  readonly mean_volatility_expansion_ratio: number | null;
}

export interface EventStudyCategorySummary {
  readonly category: ContextCategory;
  readonly event_count: number;
  /** Average signed return (bps) strictly BEFORE effective_available_timestamp_us (leakage/pricing-in check). */
  readonly pre_event_mean_signed_return_bps: number | null;
  readonly horizons: readonly Readonly<EventStudyHorizonStats>[];
}

export interface EventStudyReport {
  readonly dataset_identity: string;
  readonly target_asset: ContextAssetClass;
  readonly interval: string;
  readonly total_qualifying_events: number;
  readonly pre_event_bars: number;
  readonly overall_pre_event_signed_return_bps: number | null;
  readonly overall_horizons: readonly Readonly<EventStudyHorizonStats>[];
  readonly by_category: readonly Readonly<EventStudyCategorySummary>[];
  readonly event_study_hash: string;
}
