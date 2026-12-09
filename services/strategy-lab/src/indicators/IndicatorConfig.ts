/**
 * QuantForge Phase 6.5 — Validated IndicatorConfig & Canonical Hash.
 * Strict parameter validation with zero silent clamping.
 */

import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type {
  IndicatorConfig,
  IndicatorConfigOptions,
  IndicatorConfigPayload,
} from '../types.js';
import {
  assertPositiveFiniteNumber,
  assertPositivePeriod,
  normalizeZero,
} from './validation.js';

export const DEFAULT_INDICATOR_CONFIG_PAYLOAD: Readonly<IndicatorConfigPayload> =
  Object.freeze({
    // Moving Averages
    sma_fast_period: 20,
    sma_slow_period: 50,
    ema_fast_period: 9,
    ema_mid_period: 21,
    ema_slow_period: 50,
    ema_trend_period: 200,
    wma_period: 20,
    vwma_period: 20,

    // Momentum
    rsi_period: 14,
    stoch_rsi_period: 14,
    stoch_rsi_k: 3,
    stoch_rsi_d: 3,
    macd_fast_period: 12,
    macd_slow_period: 26,
    macd_signal_period: 9,
    roc_period: 12,
    cci_period: 20,
    williams_r_period: 14,

    // Volatility & Squeeze Channels
    bb_period: 20,
    bb_std_multiplier: 2.0,
    atr_period: 14,
    kc_ema_period: 20,
    kc_atr_period: 14,
    kc_atr_multiplier: 1.5,
    donchian_period: 20,

    // Trend Strength & Structure
    adx_period: 14,
    supertrend_atr_period: 10,
    supertrend_multiplier: 3.0,
    ichimoku_tenkan_period: 9,
    ichimoku_kijun_period: 26,
    ichimoku_senkou_b_period: 52,
    ichimoku_displacement: 26,

    // Institutional Volume & Liquidity Flow
    rolling_vwap_period: 20,
    obv_ema_period: 20,
    mfi_period: 14,
    cmf_period: 20,
  });

export function createIndicatorConfig(
  options?: IndicatorConfigOptions | IndicatorConfig,
): Readonly<IndicatorConfig> {
  const raw: IndicatorConfigPayload = {
    ...DEFAULT_INDICATOR_CONFIG_PAYLOAD,
    ...(options ?? {}),
  };

  const payload: IndicatorConfigPayload = {
    sma_fast_period: assertPositivePeriod(raw.sma_fast_period, 'sma_fast_period', 1),
    sma_slow_period: assertPositivePeriod(raw.sma_slow_period, 'sma_slow_period', 1),
    ema_fast_period: assertPositivePeriod(raw.ema_fast_period, 'ema_fast_period', 1),
    ema_mid_period: assertPositivePeriod(raw.ema_mid_period, 'ema_mid_period', 1),
    ema_slow_period: assertPositivePeriod(raw.ema_slow_period, 'ema_slow_period', 1),
    ema_trend_period: assertPositivePeriod(raw.ema_trend_period, 'ema_trend_period', 1),
    wma_period: assertPositivePeriod(raw.wma_period, 'wma_period', 1),
    vwma_period: assertPositivePeriod(raw.vwma_period, 'vwma_period', 1),

    rsi_period: assertPositivePeriod(raw.rsi_period, 'rsi_period', 1),
    stoch_rsi_period: assertPositivePeriod(raw.stoch_rsi_period, 'stoch_rsi_period', 1),
    stoch_rsi_k: assertPositivePeriod(raw.stoch_rsi_k, 'stoch_rsi_k', 1),
    stoch_rsi_d: assertPositivePeriod(raw.stoch_rsi_d, 'stoch_rsi_d', 1),
    macd_fast_period: assertPositivePeriod(raw.macd_fast_period, 'macd_fast_period', 1),
    macd_slow_period: assertPositivePeriod(raw.macd_slow_period, 'macd_slow_period', 2),
    macd_signal_period: assertPositivePeriod(raw.macd_signal_period, 'macd_signal_period', 1),
    roc_period: assertPositivePeriod(raw.roc_period, 'roc_period', 1),
    cci_period: assertPositivePeriod(raw.cci_period, 'cci_period', 1),
    williams_r_period: assertPositivePeriod(raw.williams_r_period, 'williams_r_period', 1),

    bb_period: assertPositivePeriod(raw.bb_period, 'bb_period', 2),
    bb_std_multiplier: normalizeZero(
      assertPositiveFiniteNumber(raw.bb_std_multiplier, 'bb_std_multiplier'),
    ),
    atr_period: assertPositivePeriod(raw.atr_period, 'atr_period', 1),
    kc_ema_period: assertPositivePeriod(raw.kc_ema_period, 'kc_ema_period', 1),
    kc_atr_period: assertPositivePeriod(raw.kc_atr_period, 'kc_atr_period', 1),
    kc_atr_multiplier: normalizeZero(
      assertPositiveFiniteNumber(raw.kc_atr_multiplier, 'kc_atr_multiplier'),
    ),
    donchian_period: assertPositivePeriod(raw.donchian_period, 'donchian_period', 1),

    adx_period: assertPositivePeriod(raw.adx_period, 'adx_period', 2),
    supertrend_atr_period: assertPositivePeriod(
      raw.supertrend_atr_period,
      'supertrend_atr_period',
      1,
    ),
    supertrend_multiplier: normalizeZero(
      assertPositiveFiniteNumber(raw.supertrend_multiplier, 'supertrend_multiplier'),
    ),
    ichimoku_tenkan_period: assertPositivePeriod(
      raw.ichimoku_tenkan_period,
      'ichimoku_tenkan_period',
      1,
    ),
    ichimoku_kijun_period: assertPositivePeriod(
      raw.ichimoku_kijun_period,
      'ichimoku_kijun_period',
      1,
    ),
    ichimoku_senkou_b_period: assertPositivePeriod(
      raw.ichimoku_senkou_b_period,
      'ichimoku_senkou_b_period',
      1,
    ),
    ichimoku_displacement: assertPositivePeriod(
      raw.ichimoku_displacement,
      'ichimoku_displacement',
      1,
    ),

    rolling_vwap_period: assertPositivePeriod(
      raw.rolling_vwap_period,
      'rolling_vwap_period',
      1,
    ),
    obv_ema_period: assertPositivePeriod(raw.obv_ema_period, 'obv_ema_period', 1),
    mfi_period: assertPositivePeriod(raw.mfi_period, 'mfi_period', 1),
    cmf_period: assertPositivePeriod(raw.cmf_period, 'cmf_period', 1),
  };

  if (payload.macd_fast_period >= payload.macd_slow_period) {
    throw new Error(
      `INVALID_INDICATOR_PARAM: macd_fast_period (${payload.macd_fast_period}) must be < macd_slow_period (${payload.macd_slow_period})`,
    );
  }

  const indicator_config_hash = sha256Hex(canonicalSerialize(payload));
  return deepFreeze({ ...payload, indicator_config_hash });
}
