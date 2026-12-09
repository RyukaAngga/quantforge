/**
 * QuantForge Phase 8 (Bagian 1) — Strictly Causal Context Feature Extractor & Regime Classifier.
 *
 * Extracts 18 deterministic context-aware & cross-modal features at bar t:
 *  - 14 point-in-time context features (sentiment, 5 emotions, Fear/Greed, geo risk,
 *    macro surprise, leader shock, log viral velocity, consensus, confidence)
 *  - 2 temporal & cross-modal dynamics (ctx_sentiment_momentum, ctx_sentiment_price_divergence)
 *  - 2 volatility-catalyst interactions (ctx_catalyst_volatility_interaction, ctx_squeeze_catalyst_score)
 *  - Deterministic 7-state ContextRegimeLabel classification
 */

import { deepFreeze } from '@quantforge/signal-engine';
import type { IndicatorSnapshot } from '@quantforge/strategy-lab';
import type { MarketContextSnapshot } from '@quantforge/context-intelligence';
import type {
  ContextFusionConfig,
  ContextRegimeLabel,
  FusedContextFeatureValues,
} from '../types.js';

const MIN_VOL_SCALE_FLOOR = 1e-4;

function normalizeZero(v: number): number {
  return Object.is(v, -0) ? 0 : v;
}

function round6(v: number): number {
  const r = Math.round(v * 1_000_000) / 1_000_000;
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Deterministic 7-state market context regime classifier ordered by shock severity:
 *  1. LEADER_SHOCK_TURBULENCE  (Fed Chair Powell / US President / BI Governor shock >= threshold)
 *  2. GEOPOLITICAL_SAFE_HAVEN  (geopolitical risk index >= threshold)
 *  3. VIRAL_PANIC              (viral burst + panic >= 0.50)
 *  4. VIRAL_EUPHORIA           (viral burst + greed >= 0.50)
 *  5. RISK_ON_BULLISH          (confidence >= min && asset_sentiment >= bull_threshold)
 *  6. RISK_OFF_DEFENSIVE       (confidence >= min && asset_sentiment <= bear_threshold)
 *  7. NEUTRAL_LOW_CONFIDENCE   (otherwise)
 */
export function classifyContextRegime(
  ctx: Readonly<MarketContextSnapshot>,
  config: Readonly<ContextFusionConfig>,
): ContextRegimeLabel {
  if (ctx.leader_shock_intensity >= config.leader_shock_gate_threshold) {
    return 'LEADER_SHOCK_TURBULENCE';
  }
  if (ctx.geopolitical_risk_index >= config.geo_risk_high_threshold) {
    return 'GEOPOLITICAL_SAFE_HAVEN';
  }
  if (ctx.is_viral_burst && ctx.emotions.panic >= 0.50) {
    return 'VIRAL_PANIC';
  }
  if (ctx.is_viral_burst && ctx.emotions.greed >= 0.50) {
    return 'VIRAL_EUPHORIA';
  }
  if (ctx.context_confidence >= config.min_context_confidence) {
    if (ctx.asset_sentiment_score >= config.regime_sentiment_bull_threshold) {
      return 'RISK_ON_BULLISH';
    }
    if (ctx.asset_sentiment_score <= config.regime_sentiment_bear_threshold) {
      return 'RISK_OFF_DEFENSIVE';
    }
  }
  return 'NEUTRAL_LOW_CONFIDENCE';
}

/**
 * Computes exact Sentiment-Price Divergence at bar t:
 *   D_t = (sent_t * conf_t) - tanh( ln(C_t / C_{t-W}) / max(ATR%_t * sqrt(W), 1e-4) )
 * Returns null if pastClose (C_{t-W}) or atrPct is unavailable during warm-up.
 */
export function computeSentimentPriceDivergence(params: {
  readonly asset_sentiment: number;
  readonly context_confidence: number;
  readonly current_close: number;
  readonly past_close: number | null;
  readonly atr_pct: number | null;
  readonly return_window: number;
}): number | null {
  const {
    asset_sentiment: sent,
    context_confidence: conf,
    current_close: currClose,
    past_close: pastClose,
    atr_pct: atrPct,
    return_window: windowW,
  } = params;

  if (
    typeof sent !== 'number' ||
    !Number.isFinite(sent) ||
    typeof conf !== 'number' ||
    !Number.isFinite(conf) ||
    typeof windowW !== 'number' ||
    !Number.isSafeInteger(windowW) ||
    windowW < 1
  ) {
    throw new Error(
      `INVALID_DIVERGENCE_INPUT: sent=${String(sent)}, conf=${String(conf)}, window=${String(windowW)}`,
    );
  }
  if (pastClose === null || atrPct === null) return null;
  if (
    !Number.isFinite(currClose) ||
    currClose <= 0 ||
    !Number.isFinite(pastClose) ||
    pastClose <= 0 ||
    !Number.isFinite(atrPct) ||
    atrPct < 0
  ) {
    throw new Error(
      `INVALID_DIVERGENCE_INPUT: currClose=${currClose}, pastClose=${pastClose}, atrPct=${atrPct}`,
    );
  }

  const logRet = Math.log(currClose / pastClose);
  const volScale = Math.max(atrPct * Math.sqrt(windowW), MIN_VOL_SCALE_FLOOR);
  const normalizedPriceMove = Math.tanh(logRet / volScale);
  const weightedSentiment = sent * conf;
  return round6(weightedSentiment - normalizedPriceMove);
}

/**
 * Extracts all 18 strictly causal fused features for bar t.
 */
export function extractFusedContextFeatures(params: {
  readonly indicator: Readonly<IndicatorSnapshot>;
  readonly context: Readonly<MarketContextSnapshot>;
  readonly past_close_w: number | null;
  readonly past_sentiment_k: number | null;
  readonly config: Readonly<ContextFusionConfig>;
}): Readonly<FusedContextFeatureValues> {
  const { indicator, context, past_close_w, past_sentiment_k, config } = params;

  const sentMomentum =
    past_sentiment_k !== null
      ? round6(context.asset_sentiment_score - past_sentiment_k)
      : null;

  const divergence = computeSentimentPriceDivergence({
    asset_sentiment: context.asset_sentiment_score,
    context_confidence: context.context_confidence,
    current_close: indicator.close,
    past_close: past_close_w,
    atr_pct: indicator.atr_pct,
    return_window: config.divergence_return_window,
  });

  const catalystMagnitude = Math.max(
    context.leader_shock_intensity,
    context.geopolitical_risk_index,
  );
  const catalystVolInteraction =
    indicator.atr_pct !== null ? round6(catalystMagnitude * indicator.atr_pct) : null;

  let squeezeCatalystScore: number | null = null;
  if (indicator.ttm_squeeze_on !== null) {
    squeezeCatalystScore = indicator.ttm_squeeze_on
      ? round6(
          context.asset_sentiment_score *
            context.context_confidence *
            (1 + catalystMagnitude),
        )
      : 0;
  }

  return deepFreeze({
    ctx_asset_sentiment: normalizeZero(context.asset_sentiment_score),
    ctx_raw_market_sentiment: normalizeZero(context.raw_market_sentiment),
    ctx_fear_greed_centered: round6((context.fear_greed_index - 50) / 50),
    ctx_emotion_fear: normalizeZero(context.emotions.fear),
    ctx_emotion_greed: normalizeZero(context.emotions.greed),
    ctx_emotion_optimism: normalizeZero(context.emotions.optimism),
    ctx_emotion_panic: normalizeZero(context.emotions.panic),
    ctx_emotion_uncertainty: normalizeZero(context.emotions.uncertainty),
    ctx_geopolitical_risk: normalizeZero(context.geopolitical_risk_index),
    ctx_macro_surprise: normalizeZero(context.macro_surprise_index),
    ctx_leader_shock: normalizeZero(context.leader_shock_intensity),
    ctx_viral_velocity_log: round6(Math.log1p(Math.max(0, context.viral_velocity_ratio))),
    ctx_source_consensus: normalizeZero(context.source_consensus),
    ctx_confidence: normalizeZero(context.context_confidence),
    ctx_sentiment_momentum: sentMomentum,
    ctx_sentiment_price_divergence: divergence,
    ctx_catalyst_volatility_interaction: catalystVolInteraction,
    ctx_squeeze_catalyst_score: squeezeCatalystScore,
  });
}
