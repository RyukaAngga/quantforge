/**
 * QuantForge Phase 6.5 / 7.5 — Multi-Asset Paper Execution Presets & Friction Diagnostics.
 *
 * Realistic deterministic paper-trading friction profiles across Crypto, XAUUSD (Gold),
 * Major Forex, US Equities, Indonesian Equities (BEI/IHSG), volatility-widened stress profiles,
 * and Zero-Friction control.
 *
 * TRANSPARENCY NOTE (IDX / BEI & FX/Gold):
 *  - `ID_EQUITIES_IDX` is an effective paper-friction approximation (~20 bps/side = 40 bps
 *    round-trip combining typical local broker buy/sell fees, 0.10% final sell PPh tax, and
 *    IDX levy/VAT, plus volatility-widened spread slippage). It is NOT an L2 order-book or
 *    IDX price-tick queue simulator.
 *  - `estimateOvernightRolloverDragBps()` provides a pure-UTC diagnostic for XAUUSD/Forex
 *    overnight swap/rollover drag (including triple-swap Wednesday) when positions cross 22:00 UTC.
 *  - Paper simulation ONLY — zero live exchange or broker connectivity.
 */

import { deepFreeze } from '@quantforge/signal-engine';
import { createExecutionConfig } from '@quantforge/paper-execution';
import type {
  ExecutionConfig,
  ExecutionConfigOptions,
} from '@quantforge/paper-execution';

export type MarketPresetName =
  | 'CRYPTO_SPOT'
  | 'CRYPTO_SPOT_STRESS'
  | 'XAUUSD_GOLD'
  | 'XAUUSD_GOLD_STRESS'
  | 'FOREX_MAJOR'
  | 'US_EQUITIES'
  | 'ID_EQUITIES_IDX'
  | 'ZERO_FRICTION';

export interface MarketPresetSpec {
  readonly preset_name: MarketPresetName;
  readonly description: string;
  readonly friction_model_note: string;
  readonly options: Readonly<ExecutionConfigOptions>;
}

export const MARKET_EXECUTION_PRESETS: Readonly<Record<MarketPresetName, MarketPresetSpec>> =
  deepFreeze({
    CRYPTO_SPOT: {
      preset_name: 'CRYPTO_SPOT',
      description:
        'Crypto spot / perpetual taker profile (5.0 bps taker fee + 1.0 bps fixed slippage, D2 open[i+1] fill).',
      friction_model_note: 'Static 12 bps round-trip paper approximation.',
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
    CRYPTO_SPOT_STRESS: {
      preset_name: 'CRYPTO_SPOT_STRESS',
      description:
        'Crypto volatility-widened stress profile (5.0 bps taker fee + HALF_SPREAD_PLUS_VOLATILITY spread 4 bps + 0.5*sigma).',
      friction_model_note:
        'Models dynamic spread widening during macro shocks / liquidations via past-only volatility.',
      options: {
        latency_mode: 'ZERO_LATENCY',
        slippage_model: 'HALF_SPREAD_PLUS_VOLATILITY',
        spread_bps: 4.0,
        volatility_multiplier: 0.5,
        volatility_window: 20,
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
      friction_model_note:
        'Intraday baseline without overnight swap; use XAUUSD_GOLD_STRESS & rollover diagnostic for FOMC/multi-day holds.',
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
    XAUUSD_GOLD_STRESS: {
      preset_name: 'XAUUSD_GOLD_STRESS',
      description:
        'Spot Gold (XAUUSD) macro-event stress profile (1.5 bps fee + HALF_SPREAD_PLUS_VOLATILITY spread 6 bps + 0.75*sigma).',
      friction_model_note:
        'Models spread widening around Powell/FOMC/NFP/CPI and geopolitical spikes using decision-locked volatility.',
      options: {
        latency_mode: 'ZERO_LATENCY',
        slippage_model: 'HALF_SPREAD_PLUS_VOLATILITY',
        spread_bps: 6.0,
        volatility_multiplier: 0.75,
        volatility_window: 20,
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
      friction_model_note: 'Liquid session baseline; combine with rollover diagnostic if holding past 22:00 UTC.',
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
      friction_model_note: 'Regular trading hours large-cap ETF effective cost approximation.',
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
    ID_EQUITIES_IDX: {
      preset_name: 'ID_EQUITIES_IDX',
      description:
        'Indonesian Equities (BEI/IHSG/LQ45) effective paper-friction profile: 20.0 bps/side (40 bps round-trip covering buy/sell broker fees + 0.10% final sell PPh tax + IDX levy) + volatility-widened spread.',
      friction_model_note:
        'Effective bps + tax paper approximation only — NOT an L2 order-book or IDX price-fraction tick queue simulator. Use getIdxTickSizeIdr() for IDX tick reference.',
      options: {
        latency_mode: 'ZERO_LATENCY',
        slippage_model: 'HALF_SPREAD_PLUS_VOLATILITY',
        spread_bps: 10.0,
        volatility_multiplier: 0.5,
        volatility_window: 20,
        taker_fee_bps: 20.0,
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
      friction_model_note: 'Zero transaction friction control.',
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
  if (!Object.prototype.hasOwnProperty.call(MARKET_EXECUTION_PRESETS, preset)) {
    throw new Error(`UNKNOWN_MARKET_PRESET: unsupported preset "${String(preset)}"`);
  }
  const spec = MARKET_EXECUTION_PRESETS[preset];
  return createExecutionConfig({
    ...spec.options,
    ...(overrides ?? {}),
  });
}

/**
 * Official IDX (Bursa Efek Indonesia / BEI) price-fraction tick size schedule (IDR).
 * Reference utility for Indonesian equity strategy validation (not an L2 queue simulator):
 *  - < 200         -> Rp 1
 *  - 200 to < 500  -> Rp 2
 *  - 500 to < 2000 -> Rp 5
 *  - 2000 to < 5000 -> Rp 10
 *  - >= 5000       -> Rp 25
 */
export function getIdxTickSizeIdr(priceIdr: number): number {
  if (!Number.isFinite(priceIdr) || priceIdr <= 0) {
    throw new Error(`INVALID_IDX_PRICE: priceIdr must be a positive finite number (${String(priceIdr)})`);
  }
  if (priceIdr < 200) return 1;
  if (priceIdr < 500) return 2;
  if (priceIdr < 2000) return 5;
  if (priceIdr < 5000) return 10;
  return 25;
}

const UTC_DAY_US = 86_400_000_000;
const UTC_HOUR_US = 3_600_000_000;

/**
 * Pure integer-UTC diagnostic estimating overnight swap/rollover drag (bps) for XAUUSD/Forex
 * positions crossing the rollover boundary (default 22:00 UTC), including triple-swap Wednesday
 * (1970-01-01 was Thursday => (unixDay + 4) % 7 === 3 is Wednesday). Zero wall-clock usage.
 */
export function estimateOvernightRolloverDragBps(params: {
  readonly entry_timestamp_us: number;
  readonly exit_timestamp_us: number;
  readonly daily_rollover_bps: number;
  readonly rollover_utc_hour?: number;
  readonly triple_swap_wednesday?: boolean;
}): { readonly rollover_events: number; readonly swap_days_charged: number; readonly estimated_drag_bps: number } {
  const {
    entry_timestamp_us: entryUs,
    exit_timestamp_us: exitUs,
    daily_rollover_bps: dailyBps,
  } = params;
  const rolloverHour = params.rollover_utc_hour ?? 22;
  const tripleWed = params.triple_swap_wednesday ?? true;

  if (!Number.isSafeInteger(entryUs) || !Number.isSafeInteger(exitUs) || exitUs < entryUs) {
    throw new Error('INVALID_ROLLOVER_RANGE: expected safe integer entry_timestamp_us <= exit_timestamp_us');
  }
  if (!Number.isFinite(dailyBps) || dailyBps < 0) {
    throw new Error('INVALID_ROLLOVER_BPS: daily_rollover_bps must be finite >= 0');
  }

  const startDay = Math.floor(entryUs / UTC_DAY_US);
  const endDay = Math.floor(exitUs / UTC_DAY_US);
  let rolloverEvents = 0;
  let swapDays = 0;

  for (let d = startDay; d <= endDay; d++) {
    const boundaryUs = d * UTC_DAY_US + rolloverHour * UTC_HOUR_US;
    if (boundaryUs > entryUs && boundaryUs <= exitUs) {
      rolloverEvents++;
      const dayOfWeek = (((d + 4) % 7) + 7) % 7; // 0=Sun, 1=Mon, 2=Tue, 3=Wed
      swapDays += tripleWed && dayOfWeek === 3 ? 3 : 1;
    }
  }

  return deepFreeze({
    rollover_events: rolloverEvents,
    swap_days_charged: swapDays,
    estimated_drag_bps: Object.is(swapDays * dailyBps, -0) ? 0 : swapDays * dailyBps,
  });
}
