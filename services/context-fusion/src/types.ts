/**
 * QuantForge Phase 8 — @quantforge/context-fusion
 * Authoritative Type Definitions for Context-Aware Feature Engineering & Integration.
 *
 * PHASE BOUNDARY:
 *  - 100% local, offline-capable, strictly causal (bar t depends ONLY on bars <= t
 *    and context events with available_timestamp_us <= t_close[i] - safety_margin).
 *  - ZERO live trading, ZERO AI APIs, ZERO wall-clock or non-deterministic PRNG,
 *    ZERO modifications to any of the 27 protected baseline roots of phase7.5-accepted.
 */

import type { NormalizationStatus } from '@quantforge/feature-engine';
import type { IndicatorSnapshot } from '@quantforge/strategy-lab';
import type {
  ContextAssetClass,
  MarketContextSnapshot,
} from '@quantforge/context-intelligence';

/**
 * Policy for handling multi-topic liveblogs / market roundups before context classification:
 *  - HEADLINE_ONLY (default): strips mixed-topic body snippets so only the clean headline is scored.
 *  - DROP: excludes multi-topic liveblog items entirely from ingestion.
 *  - KEEP: passes headline + body verbatim (still subject to headline/body weighting).
 */
export type LiveblogPolicy = 'HEADLINE_ONLY' | 'DROP' | 'KEEP';

export type ContextRegimeLabel =
  | 'LEADER_SHOCK_TURBULENCE'
  | 'GEOPOLITICAL_SAFE_HAVEN'
  | 'VIRAL_PANIC'
  | 'VIRAL_EUPHORIA'
  | 'RISK_ON_BULLISH'
  | 'RISK_OFF_DEFENSIVE'
  | 'NEUTRAL_LOW_CONFIDENCE';

export interface ContextFusionConfigPayload {
  /** Window W (bars) for price return in Sentiment-Price Divergence (default: 15). */
  readonly divergence_return_window: number;
  /** Window k (bars) for Sentiment Momentum delta (default: 5). */
  readonly sentiment_momentum_window: number;
  /** Strictly past-only window [t-W, t-1] for Z-score normalization (default: 60). */
  readonly zscore_window: number;
  /** Threshold in (0, 1] for LEADER_SHOCK_TURBULENCE regime & shock guard (default: 0.60). */
  readonly leader_shock_gate_threshold: number;
  /** Threshold in (0, 1] for GEOPOLITICAL_SAFE_HAVEN regime (default: 0.60). */
  readonly geo_risk_high_threshold: number;
  /** Minimum context_confidence in [0, 1] to exit NEUTRAL_LOW_CONFIDENCE (default: 0.20). */
  readonly min_context_confidence: number;
  /** Sentiment threshold > 0 for RISK_ON_BULLISH regime (default: +0.20). */
  readonly regime_sentiment_bull_threshold: number;
  /** Sentiment threshold < 0 for RISK_OFF_DEFENSIVE regime (default: -0.20). */
  readonly regime_sentiment_bear_threshold: number;
  /** Relative signal weight assigned to headline vs body (headline_weight + body_weight === 1.0). */
  readonly headline_weight: number;
  readonly body_weight: number;
  /** Handling policy for multi-topic liveblogs / roundups (default: 'HEADLINE_ONLY'). */
  readonly liveblog_policy: LiveblogPolicy;
  /** Causal safety margin subtracted from candle.end_time (default: 0 us). */
  readonly decision_safety_margin_us: number;
}

export type ContextFusionConfigOptions = Partial<ContextFusionConfigPayload>;

export interface ContextFusionConfig extends ContextFusionConfigPayload {
  readonly fusion_config_hash: string;
}

export interface ContextSanitizationStats {
  readonly input_items: number;
  readonly output_items: number;
  readonly liveblogs_detected: number;
  readonly liveblog_bodies_stripped: number;
  readonly liveblogs_dropped: number;
  readonly body_only_dampened_count: number;
}

/**
 * 16 strictly causal context-aware features + 2 cross-modal interaction features at bar t.
 * Warm-up features are explicitly `null` (never silently coerced to 0.0).
 */
export interface FusedContextFeatureValues {
  readonly ctx_asset_sentiment: number;
  readonly ctx_raw_market_sentiment: number;
  readonly ctx_fear_greed_centered: number;
  readonly ctx_emotion_fear: number;
  readonly ctx_emotion_greed: number;
  readonly ctx_emotion_optimism: number;
  readonly ctx_emotion_panic: number;
  readonly ctx_emotion_uncertainty: number;
  readonly ctx_geopolitical_risk: number;
  readonly ctx_macro_surprise: number;
  readonly ctx_leader_shock: number;
  readonly ctx_viral_velocity_log: number;
  readonly ctx_source_consensus: number;
  readonly ctx_confidence: number;
  /** sent_t - sent_{t-k}, or null during warm-up (< k prior bars). */
  readonly ctx_sentiment_momentum: number | null;
  /**
   * Sentiment-Price Divergence:
   *   (sent_t * conf_t) - tanh( ln(C_t / C_{t-W}) / max(ATR%_t * sqrt(W), 1e-4) )
   * Positive => bullish context while price lags/dips; Negative => price rallies into bearish context.
   */
  readonly ctx_sentiment_price_divergence: number | null;
  /** max(leader_shock, geo_risk) * atr_pct (or null while ATR% warms up). */
  readonly ctx_catalyst_volatility_interaction: number | null;
  /** Signed catalyst pressure during TTM Squeeze compression (0 when squeeze OFF, null in warm-up). */
  readonly ctx_squeeze_catalyst_score: number | null;
}

export const FUSED_FEATURE_NAMES: readonly (keyof FusedContextFeatureValues)[] = Object.freeze([
  'ctx_asset_sentiment',
  'ctx_raw_market_sentiment',
  'ctx_fear_greed_centered',
  'ctx_emotion_fear',
  'ctx_emotion_greed',
  'ctx_emotion_optimism',
  'ctx_emotion_panic',
  'ctx_emotion_uncertainty',
  'ctx_geopolitical_risk',
  'ctx_macro_surprise',
  'ctx_leader_shock',
  'ctx_viral_velocity_log',
  'ctx_source_consensus',
  'ctx_confidence',
  'ctx_sentiment_momentum',
  'ctx_sentiment_price_divergence',
  'ctx_catalyst_volatility_interaction',
  'ctx_squeeze_catalyst_score',
]);

/** Deeply frozen, strictly causal fused snapshot combining Technical Indicators + Market Context at bar t. */
export interface ContextFusedSnapshot {
  readonly candle_index: number;
  readonly instrument: string;
  readonly interval: string;
  readonly target_asset: ContextAssetClass;
  readonly timestamp_us: number;
  readonly fusion_config_hash: string;

  readonly regime: ContextRegimeLabel;
  readonly raw_features: Readonly<FusedContextFeatureValues>;
  readonly normalized_features: Readonly<Record<string, number | null>>;
  readonly normalization_statuses: Readonly<Record<string, NormalizationStatus>>;

  readonly indicator_snapshot: Readonly<IndicatorSnapshot>;
  readonly context_snapshot: Readonly<MarketContextSnapshot>;
  readonly fused_snapshot_hash: string;
}
