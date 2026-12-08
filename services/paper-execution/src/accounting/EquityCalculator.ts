/**
 * QuantForge Phase 6b — Hypothetical Aggregate Research Equity Calculator (§27, §28).
 *
 * Contract references:
 *  - P6-R15 : E_t = E_0 + sum(realized_net_pnl_closed) - sum(entry_fee_open) + sum(U_t^gross)
 *             Open entry fee deducted immediately; zero double-deduction on close.
 *  - P6-R16 : Strict periodic return guard (E_{t-1} > 0 and finite, E_t finite).
 *  - P6-R21 : Open position MTM unrealized gross PnL at completed candle close price.
 *  - P6-R24 : Equity sampled strictly once per completed candle close.
 *  - P6-R36 : Simultaneous overlapping hypothetical positions supported independently.
 *  - P6-R46 : Strict interval continuity t_curr - t_prev === interval_us (gap protection).
 */

import type { SignalDirection } from '@quantforge/signal-engine';
import type { EquityObservation } from '../types.js';

export interface OpenPositionForMtm {
  readonly direction: SignalDirection;
  readonly quantity: number;
  readonly entry_fill_price: number;
  readonly entry_fee: number;
}

/**
 * Computes unrealized gross PnL for a single open position at completed candle close price (§27 / P6-R21).
 * Does NOT deduct exit fees prior to closing.
 */
export function computeUnrealizedGrossPnl(
  position: OpenPositionForMtm,
  closePrice: number,
): number {
  if (!Number.isFinite(closePrice) || closePrice <= 0) {
    throw new Error(
      `INVALID_MTM_CLOSE_PRICE: expected finite positive close price (received: ${String(closePrice)})`,
    );
  }
  const u =
    position.direction === 'LONG_HYPOTHESIS'
      ? position.quantity * (closePrice - position.entry_fill_price)
      : position.quantity * (position.entry_fill_price - closePrice);
  if (!Number.isFinite(u)) {
    throw new Error(`NON_FINITE_UNREALIZED_PNL: computed ${String(u)}`);
  }
  return Object.is(u, -0) ? 0 : u;
}

/**
 * Computes periodic equity return between consecutive candle-close observations
 * with strict interval continuity & positivity guard (P6-R16, P6-R46).
 */
export function computePeriodicReturn(params: {
  readonly previousTimestampUs: number | null;
  readonly previousEquityUsdt: number | null;
  readonly currentTimestampUs: number;
  readonly currentEquityUsdt: number;
  readonly intervalUs: number;
}): number | null {
  if (params.previousTimestampUs === null || params.previousEquityUsdt === null) {
    return null;
  }
  if (params.currentTimestampUs - params.previousTimestampUs !== params.intervalUs) {
    return null;
  }
  if (
    !Number.isFinite(params.previousEquityUsdt) ||
    params.previousEquityUsdt <= 0 ||
    !Number.isFinite(params.currentEquityUsdt)
  ) {
    return null;
  }
  const r =
    (params.currentEquityUsdt - params.previousEquityUsdt) / params.previousEquityUsdt;
  if (!Number.isFinite(r)) {
    return null;
  }
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Computes a single candle-close aggregate equity observation (§27, §28).
 */
export function computeEquityObservation(params: {
  readonly candleIndex: number;
  readonly timestampUs: number;
  readonly closePrice: number;
  readonly initialEquityUsdt: number;
  readonly realizedNetPnlUsdt: number;
  readonly openPositions: readonly OpenPositionForMtm[];
  readonly previousObservation: EquityObservation | null;
  readonly intervalUs: number;
}): EquityObservation {
  let openEntryFees = 0.0;
  let unrealizedGrossPnl = 0.0;

  for (const pos of params.openPositions) {
    openEntryFees += pos.entry_fee;
    unrealizedGrossPnl += computeUnrealizedGrossPnl(pos, params.closePrice);
  }

  const equityUsdt =
    params.initialEquityUsdt +
    params.realizedNetPnlUsdt -
    openEntryFees +
    unrealizedGrossPnl;

  if (!Number.isFinite(equityUsdt)) {
    throw new Error(`NON_FINITE_EQUITY: computed equity=${String(equityUsdt)} at candle ${params.candleIndex}`);
  }

  const periodicReturn = computePeriodicReturn({
    previousTimestampUs: params.previousObservation?.timestamp_us ?? null,
    previousEquityUsdt: params.previousObservation?.equity_usdt ?? null,
    currentTimestampUs: params.timestampUs,
    currentEquityUsdt: equityUsdt,
    intervalUs: params.intervalUs,
  });

  return {
    candle_index: params.candleIndex,
    timestamp_us: params.timestampUs,
    equity_usdt: Object.is(equityUsdt, -0) ? 0 : equityUsdt,
    realized_net_pnl_usdt: Object.is(params.realizedNetPnlUsdt, -0)
      ? 0
      : params.realizedNetPnlUsdt,
    open_entry_fees_usdt: Object.is(openEntryFees, -0) ? 0 : openEntryFees,
    unrealized_gross_pnl_usdt: Object.is(unrealizedGrossPnl, -0) ? 0 : unrealizedGrossPnl,
    open_position_count: params.openPositions.length,
    periodic_return: periodicReturn,
  };
}
