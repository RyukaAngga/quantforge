/**
 * QuantForge Phase 7 — @quantforge/context-intelligence
 * Authoritative Type Definitions for Point-in-Time Market Context Intelligence.
 *
 * PHASE BOUNDARY:
 *  - 100% local, offline-capable, deterministic market context analysis.
 *  - ZERO third-party AI/LLM APIs, ZERO live trading, ZERO exchange credentials,
 *    ZERO wall-clock time or non-deterministic PRNG, ZERO look-ahead leakage.
 */

export type ContextAssetClass =
  | 'CRYPTO'
  | 'XAUUSD_GOLD'
  | 'FOREX_USD'
  | 'US_EQUITIES'
  | 'ID_EQUITIES';

export const ALL_CONTEXT_ASSET_CLASSES: readonly ContextAssetClass[] = Object.freeze([
  'CRYPTO',
  'XAUUSD_GOLD',
  'FOREX_USD',
  'US_EQUITIES',
  'ID_EQUITIES',
]);

export type ContextCategory =
  | 'POLICY_LEADER_SPEECH'
  | 'MACRO_MONETARY'
  | 'INFLATION_DATA'
  | 'LABOR_DATA'
  | 'GEOPOLITICAL_RISK'
  | 'CRYPTO_REGULATORY'
  | 'CRYPTO_SECURITY_HACK'
  | 'MARKET_STRUCTURE_LIQUIDITY'
  | 'CORPORATE_EARNINGS'
  | 'SOCIAL_VIRAL_NARRATIVE'
  | 'GENERAL_MARKET_NEWS';

export type ImpactHorizon =
  | 'IMMEDIATE_MINUTES'
  | 'INTRADAY_HOURS'
  | 'MULTI_DAY_SWING'
  | 'STRUCTURAL_REGIME';

export type SourceTier =
  | 'TIER_1_OFFICIAL'
  | 'TIER_2_ESTABLISHED_MEDIA'
  | 'TIER_3_SPECIALIST_ANALYTICS'
  | 'TIER_4_SOCIAL_UNVERIFIED'
  | 'UNKNOWN';

export interface SourceReliabilityAssessment {
  readonly normalized_source_id: string;
  readonly source_tier: SourceTier;
  readonly base_reliability: number;
  readonly clickbait_penalty: number;
  /** Final reliability in [0.05, 1.0]. */
  readonly reliability_score: number;
  readonly penalty_reasons: readonly string[];
}

/** 5-axis market psychology / emotion vector, each score in [0, 1]. */
export interface EmotionProfile {
  readonly fear: number;
  readonly greed: number;
  readonly optimism: number;
  readonly panic: number;
  readonly uncertainty: number;
}

/** Directional & relevance impact assessment for a single ContextAssetClass. */
export interface AssetImpactAssessment {
  /** Relevance weight in [0, 1] — how directly the event affects this asset class. */
  readonly relevance: number;
  /** Directional sentiment bias in [-1, +1] for this specific asset class. */
  readonly directional_bias: number;
  /** Shock/volatility amplification intensity in [0, 1]. */
  readonly shock_intensity: number;
}

export type CrossAssetImpactMap = Readonly<Record<ContextAssetClass, AssetImpactAssessment>>;

/** Optional structured macroeconomic release data for deterministic surprise scoring. */
export interface MacroReleaseData {
  readonly indicator_name: string;
  readonly country: string;
  readonly actual: number;
  readonly forecast: number;
  readonly previous: number | null;
  /** True if actual > forecast is hawkish (e.g., CPI, NFP, GDP); false if dovish (e.g., Unemployment Rate). */
  readonly higher_is_hawkish: boolean;
  /** Normalized surprise score in [-1, +1] (positive = hawkish surprise, negative = dovish surprise). */
  readonly normalized_surprise: number;
}

/** Raw ingested item from any local JSONL, CSV economic calendar, or RSS/Atom archive. */
export interface RawContextItem {
  readonly external_id?: string;
  readonly source: string;
  readonly title: string;
  readonly body?: string;
  readonly language?: 'en' | 'id' | 'mixed';
  /** Publisher release timestamp (UTC microseconds). */
  readonly published_timestamp_us: number;
  /**
   * Point-in-time availability timestamp (UTC microseconds): when the system could actually
   * observe the item. MUST satisfy available_timestamp_us >= published_timestamp_us.
   */
  readonly available_timestamp_us: number;
  readonly explicit_symbols?: readonly string[];
  readonly macro_release?: Omit<MacroReleaseData, 'normalized_surprise'>;
}

/** Deeply immutable, canonically classified, point-in-time context event. */
export interface CanonicalContextEvent {
  readonly context_event_id: string;
  readonly content_hash: string;
  readonly external_id: string | null;
  readonly source: string;
  readonly source_reliability: SourceReliabilityAssessment;

  readonly published_timestamp_us: number;
  readonly available_timestamp_us: number;

  readonly title: string;
  readonly body: string;
  readonly normalized_tokens: readonly string[];
  readonly detected_symbols: readonly string[];

  readonly category: ContextCategory;
  readonly impact_horizon: ImpactHorizon;
  /** Whether a major market-moving policy leader (Fed Chair, US President, BI Governor, Treasury) spoke. */
  readonly is_policy_leader_speech: boolean;
  readonly detected_leaders: readonly string[];

  /** Raw general market risk-on/risk-off sentiment polarity in [-1, +1]. */
  readonly raw_sentiment: number;
  readonly emotions: EmotionProfile;
  readonly geopolitical_risk_score: number;
  readonly macro_release: MacroReleaseData | null;

  /** Cross-asset directional impacts (accounts for safe-haven Gold, USD, US Equities, IDX/IHSG, Crypto). */
  readonly asset_impacts: CrossAssetImpactMap;
  readonly matched_rules: readonly string[];
}

export interface ContextEngineConfigPayload {
  /** Active lookback window in microseconds (default: 24 hours). */
  readonly active_window_us: number;
  /** Half-life in microseconds for each ImpactHorizon. */
  readonly half_life_immediate_us: number;
  readonly half_life_intraday_us: number;
  readonly half_life_multi_day_us: number;
  readonly half_life_structural_us: number;
  /** Jaccard token similarity threshold in (0, 1] for wire-reprint echo deduplication. */
  readonly dedup_jaccard_threshold: number;
  /** Maximum time gap in microseconds within which two similar headlines are grouped as echoes. */
  readonly dedup_window_us: number;
  /** Short window for viral burst detection (default: 1 hour). */
  readonly viral_short_window_us: number;
  /** Number of prior non-overlapping baseline windows (< t) for viral velocity ratio. */
  readonly viral_baseline_window_count: number;
  /** Velocity ratio threshold above which is_viral_burst === true. */
  readonly viral_burst_ratio_threshold: number;
  /** Minimum weighted reliability sum for context_confidence saturation. */
  readonly confidence_saturation_weight: number;
}

export type ContextEngineConfigOptions = Partial<ContextEngineConfigPayload>;

export interface ContextEngineConfig extends ContextEngineConfigPayload {
  readonly context_config_hash: string;
}

/** Deeply immutable, point-in-time MarketContextSnapshot at timestamp t for a target asset class. */
export interface MarketContextSnapshot {
  readonly timestamp_us: number;
  readonly target_asset: ContextAssetClass;
  readonly context_config_hash: string;

  readonly total_events_in_window: number;
  readonly unique_narratives_in_window: number;
  readonly total_echo_count: number;
  readonly policy_leader_speech_count: number;

  /** Decay- & reliability-weighted directional sentiment for `target_asset` in [-1, +1]. */
  readonly asset_sentiment_score: number;
  /** Decay- & reliability-weighted general risk sentiment in [-1, +1]. */
  readonly raw_market_sentiment: number;
  /** 5-axis decay-weighted emotion profile, each in [0, 1]. */
  readonly emotions: EmotionProfile;
  /** Composite Fear & Greed index in [0, 100] (50 = neutral when no events). */
  readonly fear_greed_index: number;
  /** Decay-weighted geopolitical risk index in [0, 1]. */
  readonly geopolitical_risk_index: number;
  /** Decay-weighted macro surprise index in [-1, +1] (+ = hawkish surprise, - = dovish surprise). */
  readonly macro_surprise_index: number;
  /** Peak policy-leader shock intensity active in window in [0, 1]. */
  readonly leader_shock_intensity: number;

  /** Ratio of current short-window attention (unique + echoes) to past-only baseline average. */
  readonly viral_velocity_ratio: number;
  readonly is_viral_burst: boolean;

  /** Agreement across independent unique narratives in [0, 1] (0 when < 2 unique narratives). */
  readonly source_consensus: number;
  /** Overall confidence in [0, 1] based on freshness, reliability, and unique narrative count. */
  readonly context_confidence: number;

  readonly dominant_category: ContextCategory | null;
  readonly top_event_ids: readonly string[];
  readonly snapshot_hash: string;
}
