/**
 * QuantForge Phase 6b — PaperOrderMatcher (§9, §10, §14, §16, §18, §19).
 *
 * Contract references:
 *  - P6-R8, P6-R26 : Next-eligible candle k > i with t_open[k] >= t_sim_exec;
 *                    t_fill = t_open[j], P_base_entry = P_open[j].
 *  - P6-R38        : Inclusive timeout upper bound t_open[k] <= t_sim_exec + max_fill_wait_us;
 *                    otherwise EXPIRED_NO_FILL (0 fills, 0 positions).
 *  - P6-R47        : Candle-count horizon exit at j + H (t_exit_fill = t_open[j + H]).
 *  - §14, §18, §19 : Fixed notional Q = V_target / P_fill_entry, taker fee on each fill,
 *                    strict PnL conservation |net_pnl - (gross_pnl - entry_fee - exit_fee)| <= 1e-12.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import type { SignalDirection } from '@quantforge/signal-engine';
import { assertSafeTimestamp } from '@quantforge/signal-engine';
import type { ExecutionConfig, PaperFill } from '../types.js';
import { applySlippage, parseCandleOpenPrice } from './SlippageModel.js';

export const PNL_CONSERVATION_EPSILON = 1e-12;

/**
 * Finds the next-eligible entry candle index j (§9, §10 / P6-R8, P6-R38):
 *  j = min { k > decisionCandleIndex | simExecUs <= candles[k].start_time <= timeoutBoundUs }
 * Returns null if no candle satisfies the inclusive timeout window (EXPIRED_NO_FILL).
 */
export function findNextEligibleEntryCandleIndex(
  candles: readonly CanonicalCandleEvent[],
  decisionCandleIndex: number,
  simExecTimestampUs: number,
  timeoutBoundTimestampUs: number,
): number | null {
  for (let k = decisionCandleIndex + 1; k < candles.length; k++) {
    const openTs = assertSafeTimestamp(candles[k].start_time, `candles[${k}].start_time`);
    if (openTs > timeoutBoundTimestampUs) {
      return null;
    }
    if (openTs >= simExecTimestampUs) {
      return k;
    }
  }
  return null;
}

export function computeTakerFeeUsdt(
  fillPrice: number,
  quantity: number,
  takerFeeBps: number,
): number {
  const fee = fillPrice * quantity * (takerFeeBps / 10_000);
  if (!Number.isFinite(fee) || fee < 0) {
    throw new Error(`INVALID_FEE: computed non-finite or negative fee (${String(fee)})`);
  }
  return Object.is(fee, -0) ? 0 : fee;
}

export function buildEntryFill(params: {
  readonly config: ExecutionConfig;
  readonly signal_id: string;
  readonly execution_request_id: string;
  readonly position_id: string;
  readonly direction: SignalDirection;
  readonly entryCandleIndex: number;
  readonly entryCandle: CanonicalCandleEvent;
  readonly slippageRate: number;
}): PaperFill {
  const timestampUs = assertSafeTimestamp(
    params.entryCandle.start_time,
    `entry_candle[${params.entryCandleIndex}].start_time`,
  );
  const basePrice = parseCandleOpenPrice(params.entryCandle, params.entryCandleIndex);
  const fillPrice = applySlippage(basePrice, params.direction, 'ENTRY', params.slippageRate);
  const quantity = params.config.target_notional_usdt / fillPrice;
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error(
      `INVALID_QUANTITY: computed non-finite or non-positive quantity (${String(quantity)})`,
    );
  }
  const feeUsdt = computeTakerFeeUsdt(fillPrice, quantity, params.config.taker_fee_bps);

  return {
    fill_id: `fill_entry_${params.signal_id}`,
    execution_request_id: params.execution_request_id,
    signal_id: params.signal_id,
    position_id: params.position_id,
    action: 'ENTRY',
    direction: params.direction,
    candle_index: params.entryCandleIndex,
    timestamp_us: timestampUs,
    base_price: basePrice,
    fill_price: fillPrice,
    slippage_rate: params.slippageRate,
    quantity,
    fee_usdt: feeUsdt,
  };
}

export function buildExitFill(params: {
  readonly config: ExecutionConfig;
  readonly signal_id: string;
  readonly execution_request_id: string;
  readonly position_id: string;
  readonly direction: SignalDirection;
  readonly quantity: number;
  readonly exitCandleIndex: number;
  readonly exitCandle: CanonicalCandleEvent;
  readonly slippageRate: number;
}): PaperFill {
  const timestampUs = assertSafeTimestamp(
    params.exitCandle.start_time,
    `exit_candle[${params.exitCandleIndex}].start_time`,
  );
  const basePrice = parseCandleOpenPrice(params.exitCandle, params.exitCandleIndex);
  const fillPrice = applySlippage(basePrice, params.direction, 'EXIT', params.slippageRate);
  const feeUsdt = computeTakerFeeUsdt(fillPrice, params.quantity, params.config.taker_fee_bps);

  return {
    fill_id: `fill_exit_${params.signal_id}`,
    execution_request_id: params.execution_request_id,
    signal_id: params.signal_id,
    position_id: params.position_id,
    action: 'EXIT',
    direction: params.direction,
    candle_index: params.exitCandleIndex,
    timestamp_us: timestampUs,
    base_price: basePrice,
    fill_price: fillPrice,
    slippage_rate: params.slippageRate,
    quantity: params.quantity,
    fee_usdt: feeUsdt,
  };
}

export function computeClosedPositionPnl(params: {
  readonly direction: SignalDirection;
  readonly quantity: number;
  readonly entryFillPrice: number;
  readonly exitFillPrice: number;
  readonly entryFee: number;
  readonly exitFee: number;
  readonly targetNotionalUsdt: number;
}): {
  readonly gross_pnl: number;
  readonly net_pnl: number;
  readonly net_return: number;
} {
  const grossPnl =
    params.direction === 'LONG_HYPOTHESIS'
      ? params.quantity * (params.exitFillPrice - params.entryFillPrice)
      : params.quantity * (params.entryFillPrice - params.exitFillPrice);
  const totalFees = params.entryFee + params.exitFee;
  const netPnl = grossPnl - totalFees;
  const netReturn = netPnl / params.targetNotionalUsdt;

  if (!Number.isFinite(grossPnl) || !Number.isFinite(netPnl) || !Number.isFinite(netReturn)) {
    throw new Error(
      `NON_FINITE_PNL: gross=${String(grossPnl)}, net=${String(netPnl)}, ret=${String(netReturn)}`,
    );
  }

  // §18 PnL conservation check: |net_pnl - (gross_pnl - entry_fee - exit_fee)| <= 1e-12
  const conservationDelta = Math.abs(netPnl - (grossPnl - params.entryFee - params.exitFee));
  if (conservationDelta > PNL_CONSERVATION_EPSILON) {
    throw new Error(
      `PNL_CONSERVATION_VIOLATION: delta=${conservationDelta} exceeds epsilon=${PNL_CONSERVATION_EPSILON}`,
    );
  }

  return {
    gross_pnl: Object.is(grossPnl, -0) ? 0 : grossPnl,
    net_pnl: Object.is(netPnl, -0) ? 0 : netPnl,
    net_return: Object.is(netReturn, -0) ? 0 : netReturn,
  };
}
