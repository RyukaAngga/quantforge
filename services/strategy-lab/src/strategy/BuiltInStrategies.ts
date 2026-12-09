/**
 * QuantForge Phase 6.5 (Bagian 2) — Legendary & Institutional Trading Strategies.
 *
 * Designed for cross-market quantitative paper research across Crypto (BTC-USDT),
 * Gold (XAUUSD), Major Forex (EURUSD/USDJPY), and Equities (SPY/Stocks):
 *  1. TurtleDonchianBreakoutStrategy       (Richard Dennis & William Eckhardt — Turtle Traders)
 *  2. TtmSqueezeMomentumStrategy           (John Carter — Volatility Squeeze Release)
 *  3. VwapInstitutionalPullbackStrategy    (Prop Desk Institutional VWAP Pullback)
 *  4. IchimokuKumoBreakoutStrategy         (Goichi Hosoda — Strictly Causal Kumo Breakout)
 *  5. SupertrendAdxMacdConfluenceStrategy  (Systematic CTA Multi-Factor Trend Following)
 *  6. SessionLiquiditySweepStrategy        (SMC Institutional Liquidity Sweep — XAUUSD & Forex)
 *  7. ConnorsRsiBollingerMeanReversionStrategy (Larry Connors — Trend-Filtered Mean Reversion)
 *  8. CompositeRuleStrategy                (Declarative Custom User Strategy Builder)
 *  9. DeterministicRandomBaselineStrategy  (SHA-256 Seeded Control Comparator)
 */

import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type {
  CompositeRuleStrategyOptions,
  MarketAssetClass,
  StrategyDecision,
  StrategyEvaluationContext,
  StrategyMetadata,
  TradingStrategy,
} from './types.js';

const UTC_DAY_US = 86_400_000_000;
const UTC_HOUR_US = 3_600_000_000;

function computeStrategyHash(
  metadata: StrategyMetadata,
  config: Record<string, unknown>,
): string {
  return sha256Hex(
    canonicalSerialize({
      strategy_id: metadata.strategy_id,
      version: metadata.version,
      config,
    }),
  );
}

function abstain(reason: string): Readonly<StrategyDecision> {
  return deepFreeze({ action: 'ABSTAIN', confidence: 0, reason });
}

function longSignal(reason: string, confidence = 0.75): Readonly<StrategyDecision> {
  return deepFreeze({ action: 'LONG_HYPOTHESIS', confidence, reason });
}

function shortSignal(reason: string, confidence = 0.75): Readonly<StrategyDecision> {
  return deepFreeze({ action: 'SHORT_HYPOTHESIS', confidence, reason });
}

function utcHourOf(timestampUs: number): number {
  const mod = ((timestampUs % UTC_DAY_US) + UTC_DAY_US) % UTC_DAY_US;
  return Math.floor(mod / UTC_HOUR_US);
}

/* ============================================================================
 * 1. Turtle Donchian Channel Breakout (Richard Dennis & William Eckhardt)
 * ============================================================================ */

export interface TurtleDonchianOptions {
  readonly min_adx?: number;
  readonly require_supertrend_alignment?: boolean;
}

export class TurtleDonchianBreakoutStrategy implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly minAdx: number;
  private readonly requireSupertrend: boolean;

  constructor(options?: TurtleDonchianOptions) {
    this.minAdx = options?.min_adx ?? 18;
    this.requireSupertrend = options?.require_supertrend_alignment ?? true;

    this.metadata = deepFreeze({
      strategy_id: 'turtle_donchian_breakout',
      display_name: 'Turtle Donchian Breakout (Dennis)',
      version: '1.0.0',
      author_lineage: 'Richard Dennis & William Eckhardt — Turtle Traders',
      target_markets: ['XAUUSD_GOLD', 'FOREX', 'CRYPTO', 'EQUITIES'] as readonly MarketAssetClass[],
      description:
        'Classic channel breakout above/below prior N-bar Donchian extremes with ADX & Supertrend regime confirmation.',
    });
    this.config = deepFreeze({
      min_adx: this.minAdx,
      require_supertrend_alignment: this.requireSupertrend,
    });
    this.strategy_config_hash = computeStrategyHash(this.metadata, { ...this.config });
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const prev = ctx.prev_indicators;
    const curr = ctx.indicators;
    if (!prev || !prev.donchian || curr.dmi_adx.adx === null || !curr.supertrend) {
      return abstain('WARMUP');
    }
    if (curr.dmi_adx.adx < this.minAdx) {
      return abstain('ADX_BELOW_THRESHOLD');
    }

    if (
      curr.close > prev.donchian.upper &&
      (!this.requireSupertrend || curr.supertrend.direction === 1)
    ) {
      return longSignal('TURTLE_BREAKOUT_UPPER_DONCHIAN', 0.8);
    }

    if (
      curr.close < prev.donchian.lower &&
      (!this.requireSupertrend || curr.supertrend.direction === -1)
    ) {
      return shortSignal('TURTLE_BREAKOUT_LOWER_DONCHIAN', 0.8);
    }

    return abstain('NO_CHANNEL_BREAKOUT');
  }
}

/* ============================================================================
 * 2. TTM Squeeze Momentum Release (John Carter)
 * ============================================================================ */

export interface TtmSqueezeOptions {
  readonly require_cmf_confirmation?: boolean;
  readonly min_roc_abs?: number;
}

export class TtmSqueezeMomentumStrategy implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly requireCmf: boolean;
  private readonly minRocAbs: number;

  constructor(options?: TtmSqueezeOptions) {
    this.requireCmf = options?.require_cmf_confirmation ?? true;
    this.minRocAbs = options?.min_roc_abs ?? 0.05;

    this.metadata = deepFreeze({
      strategy_id: 'ttm_squeeze_momentum',
      display_name: 'TTM Squeeze Release (John Carter)',
      version: '1.0.0',
      author_lineage: 'John Carter — Simpler Trading (BB inside Keltner Squeeze)',
      target_markets: ['EQUITIES', 'XAUUSD_GOLD', 'CRYPTO'] as readonly MarketAssetClass[],
      description:
        'Fires on Bollinger-inside-Keltner volatility compression release aligned with MACD histogram acceleration, ROC, and CMF.',
    });
    this.config = deepFreeze({
      require_cmf_confirmation: this.requireCmf,
      min_roc_abs: this.minRocAbs,
    });
    this.strategy_config_hash = computeStrategyHash(this.metadata, { ...this.config });
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const prev = ctx.prev_indicators;
    const curr = ctx.indicators;
    if (
      !prev ||
      prev.ttm_squeeze_on === null ||
      curr.ttm_squeeze_on === null ||
      curr.macd.histogram === null ||
      prev.macd.histogram === null ||
      curr.roc === null
    ) {
      return abstain('WARMUP');
    }

    const squeezeReleased = prev.ttm_squeeze_on === true && curr.ttm_squeeze_on === false;
    if (!squeezeReleased) {
      return abstain('NO_SQUEEZE_RELEASE');
    }

    const cmfOkLong = !this.requireCmf || (curr.cmf !== null && curr.cmf >= 0);
    const cmfOkShort = !this.requireCmf || (curr.cmf !== null && curr.cmf <= 0);

    if (
      curr.macd.histogram > 0 &&
      curr.macd.histogram > prev.macd.histogram &&
      curr.roc >= this.minRocAbs &&
      cmfOkLong
    ) {
      return longSignal('TTM_SQUEEZE_BULLISH_RELEASE', 0.82);
    }

    if (
      curr.macd.histogram < 0 &&
      curr.macd.histogram < prev.macd.histogram &&
      curr.roc <= -this.minRocAbs &&
      cmfOkShort
    ) {
      return shortSignal('TTM_SQUEEZE_BEARISH_RELEASE', 0.82);
    }

    return abstain('SQUEEZE_RELEASE_WEAK_MOMENTUM');
  }
}

/* ============================================================================
 * 3. Institutional VWAP Trend Pullback (Prop Desk Intraday Benchmark)
 * ============================================================================ */

export interface VwapPullbackOptions {
  readonly max_vwap_deviation_pct?: number;
  readonly min_rsi_long?: number;
  readonly max_rsi_long?: number;
  readonly min_rsi_short?: number;
  readonly max_rsi_short?: number;
  /** Abstain if bar-to-bar gap exceeds max_bar_gap_multiplier * candle duration (guards weekend/halt gaps). */
  readonly max_bar_gap_multiplier?: number;
}

export class VwapInstitutionalPullbackStrategy implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly maxDevPct: number;
  private readonly minRsiLong: number;
  private readonly maxRsiLong: number;
  private readonly minRsiShort: number;
  private readonly maxRsiShort: number;
  private readonly maxBarGapMultiplier: number;

  constructor(options?: VwapPullbackOptions) {
    this.maxDevPct = options?.max_vwap_deviation_pct ?? 0.35;
    this.minRsiLong = options?.min_rsi_long ?? 42;
    this.maxRsiLong = options?.max_rsi_long ?? 68;
    this.minRsiShort = options?.min_rsi_short ?? 32;
    this.maxRsiShort = options?.max_rsi_short ?? 58;
    this.maxBarGapMultiplier = options?.max_bar_gap_multiplier ?? 5;

    this.metadata = deepFreeze({
      strategy_id: 'vwap_institutional_pullback',
      display_name: 'Institutional Session VWAP Pullback',
      version: '1.0.0',
      author_lineage: 'Institutional Execution Desk — Anchored VWAP + OBV/CMF Flow',
      target_markets: ['XAUUSD_GOLD', 'EQUITIES', 'CRYPTO', 'FOREX'] as readonly MarketAssetClass[],
      description:
        'Enters controlled pullbacks near UTC Session VWAP when EMA stack, CMF accumulation/distribution, and OBV confirm institutional flow.',
    });
    this.config = deepFreeze({
      max_vwap_deviation_pct: this.maxDevPct,
      min_rsi_long: this.minRsiLong,
      max_rsi_long: this.maxRsiLong,
      min_rsi_short: this.minRsiShort,
      max_rsi_short: this.maxRsiShort,
      max_bar_gap_multiplier: this.maxBarGapMultiplier,
    });
    this.strategy_config_hash = computeStrategyHash(this.metadata, { ...this.config });
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const curr = ctx.indicators;
    const open = Number(ctx.candle.open);
    const close = curr.close;

    if (ctx.prev_candle !== null) {
      const barDurationUs = Math.max(1, ctx.candle.end_time - ctx.candle.start_time);
      const elapsedUs = ctx.candle.end_time - ctx.prev_candle.end_time;
      if (elapsedUs > barDurationUs * this.maxBarGapMultiplier) {
        return abstain('SESSION_OR_WEEKEND_GAP_GUARD');
      }
    }

    if (
      curr.session_vwap.vwap === null ||
      curr.session_vwap.deviation_pct === null ||
      curr.ema_fast === null ||
      curr.ema_mid === null ||
      curr.ema_slow === null ||
      curr.rsi === null ||
      curr.obv.obv_ema === null ||
      curr.cmf === null
    ) {
      return abstain('WARMUP');
    }

    const dev = curr.session_vwap.deviation_pct;
    const bullEmaStack = curr.ema_fast > curr.ema_mid && curr.ema_mid > curr.ema_slow;
    const bearEmaStack = curr.ema_fast < curr.ema_mid && curr.ema_mid < curr.ema_slow;

    if (
      bullEmaStack &&
      dev >= 0 &&
      dev <= this.maxDevPct &&
      close > open &&
      curr.rsi >= this.minRsiLong &&
      curr.rsi <= this.maxRsiLong &&
      curr.obv.obv > curr.obv.obv_ema &&
      curr.cmf > 0
    ) {
      return longSignal('VWAP_BULLISH_INSTITUTIONAL_PULLBACK', 0.78);
    }

    if (
      bearEmaStack &&
      dev <= 0 &&
      dev >= -this.maxDevPct &&
      close < open &&
      curr.rsi >= this.minRsiShort &&
      curr.rsi <= this.maxRsiShort &&
      curr.obv.obv < curr.obv.obv_ema &&
      curr.cmf < 0
    ) {
      return shortSignal('VWAP_BEARISH_INSTITUTIONAL_PULLBACK', 0.78);
    }

    return abstain('NO_VWAP_PULLBACK_SETUP');
  }
}

/* ============================================================================
 * 4. Ichimoku Kumo Breakout (Goichi Hosoda — Strictly Causal)
 * ============================================================================ */

export interface IchimokuBreakoutOptions {
  readonly min_adx?: number;
}

export class IchimokuKumoBreakoutStrategy implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly minAdx: number;

  constructor(options?: IchimokuBreakoutOptions) {
    this.minAdx = options?.min_adx ?? 18;

    this.metadata = deepFreeze({
      strategy_id: 'ichimoku_kumo_breakout',
      display_name: 'Ichimoku Kumo Breakout (Hosoda)',
      version: '1.0.0',
      author_lineage: 'Goichi Hosoda — Strictly Causal Active-Cloud Breakout',
      target_markets: ['XAUUSD_GOLD', 'FOREX', 'CRYPTO'] as readonly MarketAssetClass[],
      description:
        'Enters on causal Kumo cloud breakout or Tenkan/Kijun cross above/below bullish/bearish Ichimoku cloud with ADX filter.',
    });
    this.config = deepFreeze({ min_adx: this.minAdx });
    this.strategy_config_hash = computeStrategyHash(this.metadata, { ...this.config });
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const prev = ctx.prev_indicators;
    const curr = ctx.indicators;
    if (
      !prev ||
      curr.ichimoku.tenkan_sen === null ||
      curr.ichimoku.kijun_sen === null ||
      curr.ichimoku.cloud_bullish === null ||
      curr.ichimoku.price_vs_cloud === null ||
      prev.ichimoku.tenkan_sen === null ||
      prev.ichimoku.kijun_sen === null ||
      prev.ichimoku.price_vs_cloud === null ||
      curr.dmi_adx.adx === null
    ) {
      return abstain('WARMUP');
    }

    if (curr.dmi_adx.adx < this.minAdx) {
      return abstain('ADX_BELOW_THRESHOLD');
    }

    const bullCloudBreak =
      curr.ichimoku.price_vs_cloud === 'ABOVE' && prev.ichimoku.price_vs_cloud !== 'ABOVE';
    const bullTkCross =
      curr.ichimoku.tenkan_sen > curr.ichimoku.kijun_sen &&
      prev.ichimoku.tenkan_sen <= prev.ichimoku.kijun_sen;

    if (
      curr.ichimoku.price_vs_cloud === 'ABOVE' &&
      curr.ichimoku.cloud_bullish === true &&
      curr.ichimoku.tenkan_sen > curr.ichimoku.kijun_sen &&
      (bullCloudBreak || bullTkCross)
    ) {
      return longSignal(
        bullCloudBreak ? 'ICHIMOKU_BULLISH_KUMO_BREAKOUT' : 'ICHIMOKU_BULLISH_TK_CROSS',
        0.8,
      );
    }

    const bearCloudBreak =
      curr.ichimoku.price_vs_cloud === 'BELOW' && prev.ichimoku.price_vs_cloud !== 'BELOW';
    const bearTkCross =
      curr.ichimoku.tenkan_sen < curr.ichimoku.kijun_sen &&
      prev.ichimoku.tenkan_sen >= prev.ichimoku.kijun_sen;

    if (
      curr.ichimoku.price_vs_cloud === 'BELOW' &&
      curr.ichimoku.cloud_bullish === false &&
      curr.ichimoku.tenkan_sen < curr.ichimoku.kijun_sen &&
      (bearCloudBreak || bearTkCross)
    ) {
      return shortSignal(
        bearCloudBreak ? 'ICHIMOKU_BEARISH_KUMO_BREAKOUT' : 'ICHIMOKU_BEARISH_TK_CROSS',
        0.8,
      );
    }

    return abstain('NO_ICHIMOKU_TRIGGER');
  }
}

/* ============================================================================
 * 5. Supertrend + ADX + MACD + EMA-200 CTA Multi-Factor Strategy
 * ============================================================================ */

export interface SupertrendCtaOptions {
  readonly min_adx?: number;
  readonly require_ema200_filter?: boolean;
}

export class SupertrendAdxMacdConfluenceStrategy implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly minAdx: number;
  private readonly requireEma200: boolean;

  constructor(options?: SupertrendCtaOptions) {
    this.minAdx = options?.min_adx ?? 20;
    this.requireEma200 = options?.require_ema200_filter ?? true;

    this.metadata = deepFreeze({
      strategy_id: 'supertrend_adx_macd_cta',
      display_name: 'CTA Supertrend + ADX + MACD + EMA200',
      version: '1.0.0',
      author_lineage: 'Systematic CTA Multi-Factor Trend Confluence',
      target_markets: ['XAUUSD_GOLD', 'CRYPTO', 'FOREX', 'EQUITIES'] as readonly MarketAssetClass[],
      description:
        'Requires alignment of Supertrend direction, ADX/DMI directional dominance, MACD momentum cross, and macro EMA-200 regime.',
    });
    this.config = deepFreeze({
      min_adx: this.minAdx,
      require_ema200_filter: this.requireEma200,
    });
    this.strategy_config_hash = computeStrategyHash(this.metadata, { ...this.config });
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const prev = ctx.prev_indicators;
    const curr = ctx.indicators;
    if (
      !prev ||
      !curr.supertrend ||
      !prev.supertrend ||
      curr.dmi_adx.adx === null ||
      curr.dmi_adx.plus_di === null ||
      curr.dmi_adx.minus_di === null ||
      curr.macd.histogram === null ||
      prev.macd.histogram === null ||
      (this.requireEma200 && curr.ema_trend === null)
    ) {
      return abstain('WARMUP');
    }

    if (curr.dmi_adx.adx < this.minAdx) {
      return abstain('ADX_WEAK_TREND');
    }

    const stFlipBull = curr.supertrend.direction === 1 && prev.supertrend.direction === -1;
    const stFlipBear = curr.supertrend.direction === -1 && prev.supertrend.direction === 1;
    const macdCrossBull = curr.macd.histogram > 0 && prev.macd.histogram <= 0;
    const macdCrossBear = curr.macd.histogram < 0 && prev.macd.histogram >= 0;

    const macroBull = !this.requireEma200 || curr.close > curr.ema_trend!;
    const macroBear = !this.requireEma200 || curr.close < curr.ema_trend!;

    if (
      curr.supertrend.direction === 1 &&
      curr.dmi_adx.plus_di > curr.dmi_adx.minus_di &&
      curr.macd.histogram > 0 &&
      macroBull &&
      (stFlipBull || macdCrossBull)
    ) {
      return longSignal(
        stFlipBull ? 'CTA_SUPERTREND_BULL_FLIP' : 'CTA_MACD_TREND_CONTINUATION_LONG',
        0.84,
      );
    }

    if (
      curr.supertrend.direction === -1 &&
      curr.dmi_adx.minus_di > curr.dmi_adx.plus_di &&
      curr.macd.histogram < 0 &&
      macroBear &&
      (stFlipBear || macdCrossBear)
    ) {
      return shortSignal(
        stFlipBear ? 'CTA_SUPERTREND_BEAR_FLIP' : 'CTA_MACD_TREND_CONTINUATION_SHORT',
        0.84,
      );
    }

    return abstain('NO_CTA_CONFLUENCE');
  }
}

/* ============================================================================
 * 6. Institutional Liquidity Sweep / Stop-Hunt Reversal (XAUUSD & Forex SMC)
 * ============================================================================ */

export interface LiquiditySweepOptions {
  /** Inclusive UTC start hour (default 0 = 24/7; set 7 for London/NY XAUUSD session). */
  readonly session_start_utc_hour?: number;
  /** Inclusive UTC end hour (default 23 = 24/7; set 20 for London/NY XAUUSD session). */
  readonly session_end_utc_hour?: number;
  readonly oversold_rsi?: number;
  readonly overbought_rsi?: number;
  readonly min_wick_to_body_ratio?: number;
  /** Abstain if bar-to-bar gap exceeds max_bar_gap_multiplier * candle duration (guards weekend/halt gaps). */
  readonly max_bar_gap_multiplier?: number;
}

export class SessionLiquiditySweepStrategy implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly startHour: number;
  private readonly endHour: number;
  private readonly oversoldRsi: number;
  private readonly overboughtRsi: number;
  private readonly minWickRatio: number;
  private readonly maxBarGapMultiplier: number;

  constructor(options?: LiquiditySweepOptions) {
    this.startHour = options?.session_start_utc_hour ?? 0;
    this.endHour = options?.session_end_utc_hour ?? 23;
    this.oversoldRsi = options?.oversold_rsi ?? 35;
    this.overboughtRsi = options?.overbought_rsi ?? 65;
    this.minWickRatio = options?.min_wick_to_body_ratio ?? 1.0;
    this.maxBarGapMultiplier = options?.max_bar_gap_multiplier ?? 5;

    this.metadata = deepFreeze({
      strategy_id: 'session_liquidity_sweep_smc',
      display_name: 'SMC Liquidity Sweep Reversal (XAUUSD/FX)',
      version: '1.0.0',
      author_lineage: 'Institutional Stop-Hunt / Liquidity Sweep + RSI/Williams%R/MFI Exhaustion',
      target_markets: ['XAUUSD_GOLD', 'FOREX', 'CRYPTO'] as readonly MarketAssetClass[],
      description:
        'Detects causal stop-hunts sweeping prior Donchian high/low liquidity with strong wick rejection back inside range and oscillator exhaustion.',
    });
    this.config = deepFreeze({
      session_start_utc_hour: this.startHour,
      session_end_utc_hour: this.endHour,
      oversold_rsi: this.oversoldRsi,
      overbought_rsi: this.overboughtRsi,
      min_wick_to_body_ratio: this.minWickRatio,
      max_bar_gap_multiplier: this.maxBarGapMultiplier,
    });
    this.strategy_config_hash = computeStrategyHash(this.metadata, { ...this.config });
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const prev = ctx.prev_indicators;
    const curr = ctx.indicators;
    if (!prev || !prev.donchian || curr.rsi === null) {
      return abstain('WARMUP');
    }

    if (ctx.prev_candle !== null) {
      const barDurationUs = Math.max(1, ctx.candle.end_time - ctx.candle.start_time);
      const elapsedUs = ctx.candle.end_time - ctx.prev_candle.end_time;
      if (elapsedUs > barDurationUs * this.maxBarGapMultiplier) {
        return abstain('SESSION_OR_WEEKEND_GAP_GUARD');
      }
    }

    const hour = utcHourOf(curr.timestamp_us);
    const inSession =
      this.startHour <= this.endHour
        ? hour >= this.startHour && hour <= this.endHour
        : hour >= this.startHour || hour <= this.endHour;
    if (!inSession) {
      return abstain('OUTSIDE_LIQUIDITY_SESSION');
    }

    const open = Number(ctx.candle.open);
    const high = Number(ctx.candle.high);
    const low = Number(ctx.candle.low);
    const close = curr.close;

    const body = Math.abs(close - open);
    const lowerWick = Math.min(open, close) - low;
    const upperWick = high - Math.max(open, close);

    const oversold =
      curr.rsi <= this.oversoldRsi ||
      (curr.williams_r !== null && curr.williams_r <= -80) ||
      (curr.mfi !== null && curr.mfi <= 30);
    const overbought =
      curr.rsi >= this.overboughtRsi ||
      (curr.williams_r !== null && curr.williams_r >= -20) ||
      (curr.mfi !== null && curr.mfi >= 70);

    // Bullish Sell-Side Liquidity Sweep: wicks below prior Donchian low, closes back above it with rejection
    if (
      low < prev.donchian.lower &&
      close > prev.donchian.lower &&
      close > open &&
      lowerWick >= body * this.minWickRatio &&
      oversold
    ) {
      return longSignal('SMC_SELL_SIDE_LIQUIDITY_SWEEP', 0.8);
    }

    // Bearish Buy-Side Liquidity Sweep: wicks above prior Donchian high, closes back below it with rejection
    if (
      high > prev.donchian.upper &&
      close < prev.donchian.upper &&
      close < open &&
      upperWick >= body * this.minWickRatio &&
      overbought
    ) {
      return shortSignal('SMC_BUY_SIDE_LIQUIDITY_SWEEP', 0.8);
    }

    return abstain('NO_LIQUIDITY_SWEEP');
  }
}

/* ============================================================================
 * 7. Connors RSI + Bollinger + CCI Trend-Filtered Mean Reversion
 * ============================================================================ */

export interface ConnorsMeanReversionOptions {
  readonly oversold_rsi?: number;
  readonly overbought_rsi?: number;
  readonly max_percent_b_long?: number;
  readonly min_percent_b_short?: number;
  readonly cci_extreme?: number;
  readonly require_ema200_trend?: boolean;
}

export class ConnorsRsiBollingerMeanReversionStrategy implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly oversoldRsi: number;
  private readonly overboughtRsi: number;
  private readonly maxPctBLong: number;
  private readonly minPctBShort: number;
  private readonly cciExtreme: number;
  private readonly requireEma200: boolean;

  constructor(options?: ConnorsMeanReversionOptions) {
    this.oversoldRsi = options?.oversold_rsi ?? 30;
    this.overboughtRsi = options?.overbought_rsi ?? 70;
    this.maxPctBLong = options?.max_percent_b_long ?? 0.12;
    this.minPctBShort = options?.min_percent_b_short ?? 0.88;
    this.cciExtreme = options?.cci_extreme ?? 100;
    this.requireEma200 = options?.require_ema200_trend ?? true;

    this.metadata = deepFreeze({
      strategy_id: 'connors_rsi_bb_mean_reversion',
      display_name: 'Connors RSI + Bollinger Mean Reversion',
      version: '1.0.0',
      author_lineage: 'Larry Connors — Short-Term Mean Reversion in Macro Trend',
      target_markets: ['EQUITIES', 'XAUUSD_GOLD', 'FOREX'] as readonly MarketAssetClass[],
      description:
        'Buys extreme RSI + Bollinger %B/StochRSI + CCI dips strictly inside macro EMA-200 uptrends, and shorts overextended rallies in macro downtrends.',
    });
    this.config = deepFreeze({
      oversold_rsi: this.oversoldRsi,
      overbought_rsi: this.overboughtRsi,
      max_percent_b_long: this.maxPctBLong,
      min_percent_b_short: this.minPctBShort,
      cci_extreme: this.cciExtreme,
      require_ema200_trend: this.requireEma200,
    });
    this.strategy_config_hash = computeStrategyHash(this.metadata, { ...this.config });
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const curr = ctx.indicators;
    if (
      curr.rsi === null ||
      curr.bollinger === null ||
      curr.bollinger.percent_b === null ||
      curr.cci === null ||
      (this.requireEma200 && curr.ema_trend === null)
    ) {
      return abstain('WARMUP');
    }

    const macroBull = !this.requireEma200 || curr.close > curr.ema_trend!;
    const macroBear = !this.requireEma200 || curr.close < curr.ema_trend!;

    const stochLow = curr.stoch_rsi.k !== null && curr.stoch_rsi.k <= 20;
    const stochHigh = curr.stoch_rsi.k !== null && curr.stoch_rsi.k >= 80;

    if (
      macroBull &&
      curr.rsi <= this.oversoldRsi &&
      (curr.bollinger.percent_b <= this.maxPctBLong || stochLow) &&
      curr.cci <= -this.cciExtreme
    ) {
      return longSignal('CONNORS_OVERSOLD_PULLBACK_IN_UPTREND', 0.77);
    }

    if (
      macroBear &&
      curr.rsi >= this.overboughtRsi &&
      (curr.bollinger.percent_b >= this.minPctBShort || stochHigh) &&
      curr.cci >= this.cciExtreme
    ) {
      return shortSignal('CONNORS_OVERBOUGHT_RALLY_IN_DOWNTREND', 0.77);
    }

    return abstain('NO_MEAN_REVERSION_EXTREME');
  }
}

/* ============================================================================
 * 8. CompositeRuleStrategy — Declarative Custom User Strategy Builder
 * ============================================================================ */

export class CompositeRuleStrategy implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly longAll: CompositeRuleStrategyOptions['long_all'];
  private readonly longAny: NonNullable<CompositeRuleStrategyOptions['long_any']>;
  private readonly shortAll: CompositeRuleStrategyOptions['short_all'];
  private readonly shortAny: NonNullable<CompositeRuleStrategyOptions['short_any']>;
  private readonly abstainOnConflict: boolean;

  constructor(options: CompositeRuleStrategyOptions) {
    if (!options.strategy_id || options.strategy_id.trim().length === 0) {
      throw new Error('INVALID_STRATEGY_CONFIG: strategy_id must be a non-empty string');
    }
    this.longAll = [...options.long_all];
    this.longAny = [...(options.long_any ?? [])];
    this.shortAll = [...options.short_all];
    this.shortAny = [...(options.short_any ?? [])];
    this.abstainOnConflict = options.abstain_on_conflict ?? true;

    this.metadata = deepFreeze({
      strategy_id: options.strategy_id,
      display_name: options.display_name,
      version: options.version ?? '1.0.0',
      author_lineage: options.author_lineage ?? 'Custom User Composite Strategy',
      target_markets: options.target_markets ?? (['MULTI_ASSET'] as readonly MarketAssetClass[]),
      description: options.description ?? 'Declarative composite multi-indicator strategy.',
    });

    this.config = deepFreeze({
      rule_parameters: options.rule_parameters ?? {},
      long_all_names: this.longAll.map((r) => r.name),
      long_any_names: this.longAny.map((r) => r.name),
      short_all_names: this.shortAll.map((r) => r.name),
      short_any_names: this.shortAny.map((r) => r.name),
      abstain_on_conflict: this.abstainOnConflict,
    });
    this.strategy_config_hash = computeStrategyHash(this.metadata, { ...this.config });
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const longMatches =
      (this.longAll.length > 0 || this.longAny.length > 0) &&
      this.longAll.every((r) => r.test(ctx)) &&
      (this.longAny.length === 0 || this.longAny.some((r) => r.test(ctx)));

    const shortMatches =
      (this.shortAll.length > 0 || this.shortAny.length > 0) &&
      this.shortAll.every((r) => r.test(ctx)) &&
      (this.shortAny.length === 0 || this.shortAny.some((r) => r.test(ctx)));

    if (longMatches && shortMatches) {
      return this.abstainOnConflict
        ? abstain('COMPOSITE_CONFLICT_ABSTAIN')
        : longSignal('COMPOSITE_LONG_PRIORITY', 0.75);
    }
    if (longMatches) {
      return longSignal('COMPOSITE_LONG_MATCH', 0.75);
    }
    if (shortMatches) {
      return shortSignal('COMPOSITE_SHORT_MATCH', 0.75);
    }
    return abstain('COMPOSITE_NO_MATCH');
  }
}

/* ============================================================================
 * 9. Deterministic SHA-256 Random Control Baseline (Scientific Comparator)
 * ============================================================================ */

export interface RandomBaselineOptions {
  readonly seed?: number;
  /** Probability in (0, 1] of emitting a trade signal on any bar (split 50/50 LONG/SHORT). */
  readonly signal_probability?: number;
}

export class DeterministicRandomBaselineStrategy implements TradingStrategy {
  public readonly metadata: Readonly<StrategyMetadata>;
  public readonly config: Readonly<Record<string, unknown>>;
  public readonly strategy_config_hash: string;

  private readonly seed: number;
  private readonly signalProbability: number;

  constructor(options?: RandomBaselineOptions) {
    this.seed = options?.seed ?? 42;
    this.signalProbability = options?.signal_probability ?? 0.08;
    if (!Number.isSafeInteger(this.seed)) {
      throw new Error(`INVALID_STRATEGY_CONFIG: seed must be a safe integer (${String(this.seed)})`);
    }
    if (
      !Number.isFinite(this.signalProbability) ||
      this.signalProbability <= 0 ||
      this.signalProbability > 1
    ) {
      throw new Error(
        `INVALID_STRATEGY_CONFIG: signal_probability must be in (0, 1] (${String(this.signalProbability)})`,
      );
    }

    this.metadata = deepFreeze({
      strategy_id: `deterministic_random_baseline_s${this.seed}`,
      display_name: `Random Control Baseline (seed=${this.seed})`,
      version: '1.0.0',
      author_lineage: 'QuantForge Scientific Null Comparator (SHA-256)',
      target_markets: ['MULTI_ASSET'] as readonly MarketAssetClass[],
      description:
        'Deterministic SHA-256 seeded coin-flip control strategy to test whether active strategies beat chance after costs.',
    });
    this.config = deepFreeze({
      seed: this.seed,
      signal_probability: this.signalProbability,
    });
    this.strategy_config_hash = computeStrategyHash(this.metadata, { ...this.config });
  }

  public evaluate(ctx: StrategyEvaluationContext): Readonly<StrategyDecision> {
    const digest = sha256Hex(
      `${this.seed}:${ctx.candle.instrument}:${ctx.candle.interval}:${ctx.candle_index}:${ctx.indicators.timestamp_us}`,
    );
    // Map first 8 hex chars to uniform u in [0, 1)
    const u = parseInt(digest.slice(0, 8), 16) / 0x1_0000_0000;
    if (u >= this.signalProbability) {
      return abstain('RANDOM_CONTROL_ABSTAIN');
    }
    const dirBit = parseInt(digest.slice(8, 10), 16) & 1;
    return dirBit === 0
      ? longSignal('RANDOM_CONTROL_LONG', 0.5)
      : shortSignal('RANDOM_CONTROL_SHORT', 0.5);
  }
}

/**
 * Creates the full 8-strategy institutional benchmark suite (7 legendary strategies + 1 random control).
 */
export function createDefaultInstitutionalStrategySuite(options?: {
  readonly random_seed?: number;
  readonly xauusd_session_filter?: boolean;
}): readonly TradingStrategy[] {
  return [
    new TurtleDonchianBreakoutStrategy(),
    new TtmSqueezeMomentumStrategy(),
    new VwapInstitutionalPullbackStrategy(),
    new IchimokuKumoBreakoutStrategy(),
    new SupertrendAdxMacdConfluenceStrategy(),
    new SessionLiquiditySweepStrategy(
      options?.xauusd_session_filter
        ? { session_start_utc_hour: 7, session_end_utc_hour: 20 }
        : undefined,
    ),
    new ConnorsRsiBollingerMeanReversionStrategy(),
    new DeterministicRandomBaselineStrategy({ seed: options?.random_seed ?? 42 }),
  ];
}
