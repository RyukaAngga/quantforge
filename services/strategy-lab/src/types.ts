/**
 * QuantForge Phase 6.5 — @quantforge/strategy-lab
 * Authoritative Type Definitions for Causal Technical Indicators & Strategy Lab.
 *
 * PHASE BOUNDARY:
 *  - 100% local, offline, deterministic, strictly causal (bar t uses ONLY bars <= t).
 *  - ZERO live trading, ZERO exchange SDKs, ZERO AI APIs, ZERO wall-clock time or non-deterministic PRNG.
 */

export interface OhlcvBar {
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly timestamp_us: number;
  /** Inclusive UTC bar open timestamp in microseconds (used for UTC daily session anchoring). */
  readonly start_time_us?: number;
}

export interface BollingerBandsValue {
  readonly middle: number;
  readonly upper: number;
  readonly lower: number;
  /** (upper - lower) / middle — relative band width (BBW). */
  readonly bandwidth: number;
  /** (close - lower) / (upper - lower), or null when upper === lower. */
  readonly percent_b: number | null;
}

export interface StochRsiValue {
  readonly k: number | null;
  readonly d: number | null;
}

export interface MacdValue {
  readonly macd_line: number | null;
  readonly signal_line: number | null;
  readonly histogram: number | null;
}

export interface KeltnerChannelValue {
  readonly middle: number;
  readonly upper: number;
  readonly lower: number;
}

export interface DonchianChannelValue {
  readonly upper: number;
  readonly lower: number;
  readonly middle: number;
  /** (upper - lower) / middle */
  readonly width_pct: number;
}

export interface DmiAdxValue {
  readonly plus_di: number | null;
  readonly minus_di: number | null;
  readonly dx: number | null;
  readonly adx: number | null;
}

export interface SupertrendValue {
  readonly value: number;
  /** +1 for bullish uptrend support, -1 for bearish downtrend resistance. */
  readonly direction: 1 | -1;
  readonly upper_band: number;
  readonly lower_band: number;
}

export type CloudPosition = 'ABOVE' | 'INSIDE' | 'BELOW';

/**
 * Strictly causal Ichimoku snapshot at bar t.
 * Senkou Span A & B exposed here are the ACTIVE cloud sitting at bar t, computed
 * purely from historical bars (t - displacement), NEVER peeking at future bars.
 */
export interface IchimokuValue {
  readonly tenkan_sen: number | null;
  readonly kijun_sen: number | null;
  readonly senkou_span_a_current: number | null;
  readonly senkou_span_b_current: number | null;
  readonly cloud_bullish: boolean | null;
  readonly price_vs_cloud: CloudPosition | null;
}

export interface SessionVwapValue {
  readonly vwap: number | null;
  readonly deviation_pct: number | null;
  readonly cumulative_volume: number;
  readonly session_day_utc: number;
}

export interface RollingVwapValue {
  readonly vwap: number | null;
  readonly deviation_pct: number | null;
}

export interface ObvValue {
  readonly obv: number;
  readonly obv_ema: number | null;
}

/**
 * Complete behavior-affecting configuration payload for TechnicalIndicatorEngine.
 * Hashed canonically into `indicator_config_hash`.
 */
export interface IndicatorConfigPayload {
  // Moving Averages
  readonly sma_fast_period: number;
  readonly sma_slow_period: number;
  readonly ema_fast_period: number;
  readonly ema_mid_period: number;
  readonly ema_slow_period: number;
  readonly ema_trend_period: number;
  readonly wma_period: number;
  readonly vwma_period: number;

  // Momentum
  readonly rsi_period: number;
  readonly stoch_rsi_period: number;
  readonly stoch_rsi_k: number;
  readonly stoch_rsi_d: number;
  readonly macd_fast_period: number;
  readonly macd_slow_period: number;
  readonly macd_signal_period: number;
  readonly roc_period: number;
  readonly cci_period: number;
  readonly williams_r_period: number;

  // Volatility & Squeeze Channels
  readonly bb_period: number;
  readonly bb_std_multiplier: number;
  readonly atr_period: number;
  readonly kc_ema_period: number;
  readonly kc_atr_period: number;
  readonly kc_atr_multiplier: number;
  readonly donchian_period: number;

  // Trend Strength & Structure
  readonly adx_period: number;
  readonly supertrend_atr_period: number;
  readonly supertrend_multiplier: number;
  readonly ichimoku_tenkan_period: number;
  readonly ichimoku_kijun_period: number;
  readonly ichimoku_senkou_b_period: number;
  readonly ichimoku_displacement: number;

  // Institutional Volume & Liquidity Flow
  readonly rolling_vwap_period: number;
  readonly obv_ema_period: number;
  readonly mfi_period: number;
  readonly cmf_period: number;
}

export type IndicatorConfigOptions = Partial<IndicatorConfigPayload>;

export interface IndicatorConfig extends IndicatorConfigPayload {
  readonly indicator_config_hash: string;
}

/**
 * Deeply frozen, strictly causal snapshot of all 19 market indicators at bar index t.
 */
export interface IndicatorSnapshot {
  readonly candle_index: number;
  readonly instrument: string;
  readonly interval: string;
  readonly timestamp_us: number;
  readonly close: number;
  readonly indicator_config_hash: string;

  // Moving Averages
  readonly sma_fast: number | null;
  readonly sma_slow: number | null;
  readonly ema_fast: number | null;
  readonly ema_mid: number | null;
  readonly ema_slow: number | null;
  readonly ema_trend: number | null;
  readonly wma: number | null;
  readonly vwma: number | null;

  // Momentum
  readonly rsi: number | null;
  readonly stoch_rsi: StochRsiValue;
  readonly macd: MacdValue;
  readonly roc: number | null;
  readonly cci: number | null;
  readonly williams_r: number | null;

  // Volatility & Squeeze
  readonly bollinger: BollingerBandsValue | null;
  readonly atr: number | null;
  readonly atr_pct: number | null;
  readonly keltner: KeltnerChannelValue | null;
  /** True when Bollinger Bands sit strictly inside Keltner Channels (compression regime). */
  readonly ttm_squeeze_on: boolean | null;
  readonly donchian: DonchianChannelValue | null;

  // Trend Strength & Structure
  readonly dmi_adx: DmiAdxValue;
  readonly supertrend: SupertrendValue | null;
  readonly ichimoku: IchimokuValue;

  // Institutional Volume & Liquidity Flow
  readonly session_vwap: SessionVwapValue;
  readonly rolling_vwap: RollingVwapValue;
  readonly obv: ObvValue;
  readonly mfi: number | null;
  readonly cmf: number | null;
}
