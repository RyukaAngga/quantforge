/**
 * QuantForge Phase 8 (Bagian 2) — Context-Native Hybrid Strategies.
 *
 * Two strictly causal strategies combining Phase 6.5 technical structure directly with
 * Phase 7/8 Market Context Intelligence:
 *  1. MacroCatalystBreakoutStrategy    : Technical breakout/VWAP momentum confirmed by
 *                                        high-confidence macro/leader/geopolitical catalyst.
 *  2. SentimentPriceDivergenceStrategy : Enters extreme Sentiment-Price Divergence backed by
 *                                        RSI/Bollinger technical confirmation & source consensus.
 */

import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type {
  MarketAssetClass,
  StrategyDecision,
  StrategyEvaluationContext,
  StrategyMetadata,
  TradingStrategy,
} from '@quantforge/strategy-lab';
import type { ContextFusedSnapshot } from '../types.js';

function abstain(reason: string): Readonly<StrategyDecision> {
  return deepFreeze({ action: 'ABSTAIN', confidence: 0, reason });
}

/* ============================================================================
 * 1. MacroCatalystBreakoutStrategy (Technical Breakout + Macro/Leader Catalyst)
 * ============================================================================ */

export interface MacroCatalystBreakoutOptions {
  readonly min_context_confidence?: number;
  readonly min_abs_sentiment?: number;
  readonly min_catalyst_intensity?: number;
}

export class MacroCatalystBreakoutStrategy implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly fusedByIndex: ReadonlyMap<number, Readonly<ContextFusedSnapshot>>;
  private readonly minConf: number;
  private readonly minSent: number;
  private readonly minCatalyst: number;

  constructor(
    fusedSnapshots: readonly Readonly<ContextFusedSnapshot>[],
    options?: MacroCatalystBreakoutOptions,
  ) {
    const map = new Map<number, Readonly<ContextFusedSnapshot>>();
    for (const s of fusedSnapshots) map.set(s.candle_index, s);
    this.fusedByIndex = map;

    this.minConf = options?.min_context_confidence ?? 0.25;
    this.minSent = options?.min_abs_sentiment ?? 0.25;
    this.minCatalyst = options?.min_catalyst_intensity ?? 0.25;

    this.metadata = deepFreeze({
      strategy_id: 'macro_catalyst_breakout_hybrid',
      display_name: 'Hybrid Macro Catalyst Breakout (Tech + Context)',
      version: '1.0.0',
      author_lineage: 'QuantForge Phase 8 Hybrid — Breakout/VWAP + Leader/Macro/Geo Catalyst',
      target_markets: ['XAUUSD_GOLD', 'CRYPTO', 'FOREX', 'EQUITIES'] as readonly MarketAssetClass[],
      description:
        'Fires when technical Donchian/EMA/VWAP momentum aligns with a fresh high-confidence policy leader speech, macro surprise, or geopolitical catalyst.',
    });
    this.config = deepFreeze({
      min_context_confidence: this.minConf,
      min_abs_sentiment: this.minSent,
      min_catalyst_intensity: this.minCatalyst,
    });
    this.strategy_config_hash = sha256Hex(
      canonicalSerialize({
        strategy_id: this.metadata.strategy_id,
        version: this.metadata.version,
        config: this.config,
      }),
    );
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const prev = ctx.prev_indicators;
    const curr = ctx.indicators;
    const fused = this.fusedByIndex.get(ctx.candle_index);
    if (!prev || !fused || !prev.donchian || curr.ema_fast === null || curr.ema_mid === null) {
      return abstain('WARMUP');
    }

    const f = fused.raw_features;
    if (f.ctx_confidence < this.minConf) {
      return abstain('LOW_CONTEXT_CONFIDENCE');
    }

    const catalyst = Math.max(
      f.ctx_leader_shock,
      f.ctx_geopolitical_risk,
      Math.abs(f.ctx_macro_surprise),
    );
    if (catalyst < this.minCatalyst) {
      return abstain('NO_ACTIVE_MACRO_CATALYST');
    }

    const bullTech =
      curr.close > prev.donchian.upper ||
      (curr.session_vwap.vwap !== null &&
        curr.close > curr.session_vwap.vwap &&
        curr.ema_fast > curr.ema_mid);
    const bearTech =
      curr.close < prev.donchian.lower ||
      (curr.session_vwap.vwap !== null &&
        curr.close < curr.session_vwap.vwap &&
        curr.ema_fast < curr.ema_mid);

    if (bullTech && f.ctx_asset_sentiment >= this.minSent) {
      return deepFreeze({
        action: 'LONG_HYPOTHESIS',
        confidence: Number(Math.min(0.95, 0.65 + 0.30 * f.ctx_confidence).toFixed(6)),
        reason: `HYBRID_MACRO_CATALYST_LONG:${fused.regime}`,
      });
    }

    if (bearTech && f.ctx_asset_sentiment <= -this.minSent) {
      return deepFreeze({
        action: 'SHORT_HYPOTHESIS',
        confidence: Number(Math.min(0.95, 0.65 + 0.30 * f.ctx_confidence).toFixed(6)),
        reason: `HYBRID_MACRO_CATALYST_SHORT:${fused.regime}`,
      });
    }

    return abstain('NO_CATALYST_TECH_ALIGNMENT');
  }
}

/* ============================================================================
 * 2. SentimentPriceDivergenceStrategy (Underreaction / Exhaustion Hybrid)
 * ============================================================================ */

export interface SentimentDivergenceStrategyOptions {
  readonly min_abs_divergence?: number;
  readonly min_context_confidence?: number;
  readonly min_source_consensus?: number;
  readonly max_rsi_long?: number;
  readonly min_rsi_short?: number;
}

export class SentimentPriceDivergenceStrategy implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly fusedByIndex: ReadonlyMap<number, Readonly<ContextFusedSnapshot>>;
  private readonly minDiv: number;
  private readonly minConf: number;
  private readonly minConsensus: number;
  private readonly maxRsiLong: number;
  private readonly minRsiShort: number;

  constructor(
    fusedSnapshots: readonly Readonly<ContextFusedSnapshot>[],
    options?: SentimentDivergenceStrategyOptions,
  ) {
    const map = new Map<number, Readonly<ContextFusedSnapshot>>();
    for (const s of fusedSnapshots) map.set(s.candle_index, s);
    this.fusedByIndex = map;

    this.minDiv = options?.min_abs_divergence ?? 0.60;
    this.minConf = options?.min_context_confidence ?? 0.25;
    this.minConsensus = options?.min_source_consensus ?? 0.0;
    this.maxRsiLong = options?.max_rsi_long ?? 55;
    this.minRsiShort = options?.min_rsi_short ?? 45;

    this.metadata = deepFreeze({
      strategy_id: 'sentiment_price_divergence_hybrid',
      display_name: 'Hybrid Sentiment-Price Divergence (Tech + Context)',
      version: '1.0.0',
      author_lineage: 'QuantForge Phase 8 Hybrid — Cross-Modal Sentiment-Price Divergence',
      target_markets: ['XAUUSD_GOLD', 'CRYPTO', 'FOREX', 'EQUITIES'] as readonly MarketAssetClass[],
      description:
        'Enters bullish/bearish Sentiment-Price Divergences confirmed by RSI/Bollinger positioning and source consensus.',
    });
    this.config = deepFreeze({
      min_abs_divergence: this.minDiv,
      min_context_confidence: this.minConf,
      min_source_consensus: this.minConsensus,
      max_rsi_long: this.maxRsiLong,
      min_rsi_short: this.minRsiShort,
    });
    this.strategy_config_hash = sha256Hex(
      canonicalSerialize({
        strategy_id: this.metadata.strategy_id,
        version: this.metadata.version,
        config: this.config,
      }),
    );
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const curr = ctx.indicators;
    const fused = this.fusedByIndex.get(ctx.candle_index);
    if (
      !fused ||
      fused.raw_features.ctx_sentiment_price_divergence === null ||
      curr.rsi === null ||
      curr.bollinger === null ||
      curr.bollinger.percent_b === null
    ) {
      return abstain('WARMUP');
    }

    const f = fused.raw_features;
    if (f.ctx_confidence < this.minConf || f.ctx_source_consensus < this.minConsensus) {
      return abstain('INSUFFICIENT_CONTEXT_QUALITY');
    }

    const div = f.ctx_sentiment_price_divergence!;
    if (
      div >= this.minDiv &&
      f.ctx_asset_sentiment > 0 &&
      (curr.rsi <= this.maxRsiLong || curr.bollinger.percent_b <= 0.40)
    ) {
      return deepFreeze({
        action: 'LONG_HYPOTHESIS',
        confidence: Number(Math.min(0.95, 0.60 + 0.25 * f.ctx_confidence).toFixed(6)),
        reason: 'HYBRID_BULLISH_SENTIMENT_DIVERGENCE',
      });
    }

    if (
      div <= -this.minDiv &&
      f.ctx_asset_sentiment < 0 &&
      (curr.rsi >= this.minRsiShort || curr.bollinger.percent_b >= 0.60)
    ) {
      return deepFreeze({
        action: 'SHORT_HYPOTHESIS',
        confidence: Number(Math.min(0.95, 0.60 + 0.25 * f.ctx_confidence).toFixed(6)),
        reason: 'HYBRID_BEARISH_SENTIMENT_DIVERGENCE',
      });
    }

    return abstain('NO_SENTIMENT_PRICE_DIVERGENCE');
  }
}
