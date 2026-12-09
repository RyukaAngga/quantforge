/**
 * QuantForge Phase 6.5 (Bagian 2) — Multi-Asset Paper Execution Presets.
 *
 * Realistic deterministic paper-trading friction profiles across Crypto, XAUUSD (Gold),
 * Major Forex, US Equities, and Zero-Friction (for isolating gross alpha vs execution drag).
 * Paper simulation ONLY — zero live exchange or broker connectivity.
 */

import { deepFreeze } from '@quantforge/signal-engine';
import { createExecutionConfig } from '@quantforge/paper-execution';
import type {
  ExecutionConfig,
  ExecutionConfigOptions,
} from '@quantforge/paper-execution';

export type MarketPresetName =
  | 'CRYPTO_SPOT'
  | 'XAUUSD_GOLD'
  | 'FOREX_MAJOR'
  | 'US_EQUITIES'
  | 'ZERO_FRICTION';

export interface MarketPresetSpec {
  readonly preset_name: MarketPresetName;
  readonly description: string;
  readonly options: Readonly<ExecutionConfigOptions>;
}

export const MARKET_EXECUTION_PRESETS: Readonly<Record<MarketPresetName, MarketPresetSpec>> =
  deepFreeze({
    CRYPTO_SPOT: {
      preset_name: 'CRYPTO_SPOT',
      description:
        'Crypto spot / perpetual taker profile (5.0 bps taker fee + 1.0 bps fixed slippage, D2 open[i+1] fill).',
      options: {
        latency_mode: 'ZERO_LATENCY',
        slippage_model: 'FIXED_BPS',
        fixed_slippage_bps: 1.0,
        taker_fee_bps: 5.0,
        initial_equity_usdt: 10_000,
        target_notional_usdt: 1_000,
        p_meta_threshold: 0.0,
        min_predicted_return: -1.0,
      },
    },
    XAUUSD_GOLD: {
      preset_name: 'XAUUSD_GOLD',
      description:
        'Spot Gold (XAUUSD) institutional ECN paper profile (1.5 bps commission/spread + 1.0 bps slippage per side).',
      options: {
        latency_mode: 'ZERO_LATENCY',
        slippage_model: 'FIXED_BPS',
        fixed_slippage_bps: 1.0,
        taker_fee_bps: 1.5,
        initial_equity_usdt: 10_000,
        target_notional_usdt: 1_000,
        p_meta_threshold: 0.0,
        min_predicted_return: -1.0,
      },
    },
    FOREX_MAJOR: {
      preset_name: 'FOREX_MAJOR',
      description:
        'Major FX (EURUSD/USDJPY/GBPUSD) institutional ECN paper profile (0.5 bps fee + 0.5 bps slippage per side).',
      options: {
        latency_mode: 'ZERO_LATENCY',
        slippage_model: 'FIXED_BPS',
        fixed_slippage_bps: 0.5,
        taker_fee_bps: 0.5,
        initial_equity_usdt: 10_000,
        target_notional_usdt: 1_000,
        p_meta_threshold: 0.0,
        min_predicted_return: -1.0,
      },
    },
    US_EQUITIES: {
      preset_name: 'US_EQUITIES',
      description:
        'Liquid US Equities / ETF (SPY/QQQ/large-cap) paper profile (0.5 bps fee + 1.0 bps slippage per side).',
      options: {
        latency_mode: 'ZERO_LATENCY',
        slippage_model: 'FIXED_BPS',
        fixed_slippage_bps: 1.0,
        taker_fee_bps: 0.5,
        initial_equity_usdt: 10_000,
        target_notional_usdt: 1_000,
        p_meta_threshold: 0.0,
        min_predicted_return: -1.0,
      },
    },
    ZERO_FRICTION: {
      preset_name: 'ZERO_FRICTION',
      description:
        'Zero-cost control profile (0 bps fee + 0 bps slippage) to measure pure gross signal edge vs cost drag.',
      options: {
        latency_mode: 'ZERO_LATENCY',
        slippage_model: 'FIXED_BPS',
        fixed_slippage_bps: 0.0,
        taker_fee_bps: 0.0,
        initial_equity_usdt: 10_000,
        target_notional_usdt: 1_000,
        p_meta_threshold: 0.0,
        min_predicted_return: -1.0,
      },
    },
  });

export function createMarketExecutionConfig(
  preset: MarketPresetName,
  overrides?: ExecutionConfigOptions,
): Readonly<ExecutionConfig> {
  const spec = MARKET_EXECUTION_PRESETS[preset];
  if (!spec) {
    throw new Error(`UNKNOWN_MARKET_PRESET: unsupported preset "${String(preset)}"`);
  }
  return createExecutionConfig({
    ...spec.options,
    ...(overrides ?? {}),
  });
}
