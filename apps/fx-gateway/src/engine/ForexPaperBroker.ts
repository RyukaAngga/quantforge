/**
 * QuantForge Phase 10 — Deterministic Forex Paper Broker State Machine.
 *
 * Implements realistic MT5/cTrader-grade virtual execution semantics:
 * - Bid/Ask asymmetric entries & exits (BUY @ Ask -> exit @ Bid; SELL @ Bid -> exit @ Ask)
 * - Market + Pending Orders (BUY_LIMIT, SELL_LIMIT, BUY_STOP, SELL_STOP) with gap fills
 * - Strict SL_FIRST_CONSERVATIVE intra-bar collision policy (zero fake alpha)
 * - Overnight rollover swap (22:00 UTC + triple-swap Wednesday)
 * - Set BEP, Partial Close, Modify TP/SL (chart drag-and-drop), Close / Close All
 * - Margin Call (<= 100%) & Auto Stop-Out (<= 50%, closing largest losing position first)
 *
 * Zero real money, zero broker credentials, zero Date.now() in simulation logic.
 */

import type {
  AccountTelemetry,
  ContextShockGuardStatus,
  EvaluationEvent,
  ForexCloseReason,
  ForexSide,
  FxOrder,
  FxPosition,
  FxQuote,
  FxRateMap,
  OpenPositionLiveView,
  PlaceOrderInput,
  ReplayOhlcBar,
} from '../types.js';
import { DEFAULT_ACCOUNT_ID, ForexDatabase } from '../db/ForexDatabase.js';
import {
  assertFinitePositive,
  computeAccountTelemetry,
  computeBreakEvenPrice,
  computeCommissionUsd,
  computeFloatingPositionMetrics,
  computeMarketSlippagePips,
  computePipValueUsd,
  computePricePips,
  computeRequiredMarginUsd,
  computeSwapUsd,
  computeUnits,
  countRolloverSwapDays,
  detectActiveUtcSessions,
  roundTo,
} from './ForexMath.js';

export class ForexBrokerError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, statusCode = 400, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ForexBrokerError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class ForexPaperBroker {
  private readonly db: ForexDatabase;
  private idSeq = 1;

  constructor(db: ForexDatabase) {
    this.db = db;
  }

  private nextId(prefix: string, timestampUs: number): string {
    const seq = this.idSeq++;
    return `${prefix}-${timestampUs}-${seq}`;
  }

  buildFxRateMap(quotes: ReadonlyMap<string, FxQuote>): FxRateMap {
    const rates: Record<string, number> = {};
    for (const [sym, q] of quotes.entries()) {
      rates[sym] = q.mid;
    }
    return rates;
  }

  getLiveOpenPositions(
    quotes: ReadonlyMap<string, FxQuote>,
    accountId = DEFAULT_ACCOUNT_ID,
  ): OpenPositionLiveView[] {
    const fxRates = this.buildFxRateMap(quotes);
    const open = this.db.listPositions(accountId, 'OPEN');
    return open.map((pos) => {
      const inst = this.db.getInstrument(pos.symbol);
      const q = quotes.get(pos.symbol);
      if (!q) {
        return {
          ...pos,
          mark_price: pos.open_price,
          current_bid: pos.open_price,
          current_ask: pos.open_price,
          floating_pips: 0,
          floating_pnl_usd: 0,
        };
      }
      return computeFloatingPositionMetrics(pos, inst, q, fxRates);
    });
  }

  getAccountTelemetry(
    quotes: ReadonlyMap<string, FxQuote>,
    accountId = DEFAULT_ACCOUNT_ID,
  ): AccountTelemetry {
    const acct = this.db.getAccount(accountId);
    const openLive = this.getLiveOpenPositions(quotes, accountId);
    return computeAccountTelemetry(acct, openLive);
  }

  private validateTpSl(
    side: ForexSide,
    refPrice: number,
    tpPrice: number | null,
    slPrice: number | null,
    minStopDistance: number,
  ): void {
    if (tpPrice !== null) {
      assertFinitePositive(tpPrice, 'INVALID_TP_PRICE');
      if (side === 'BUY' && tpPrice <= refPrice + minStopDistance) {
        throw new ForexBrokerError(
          'INVALID_TP_DIRECTION',
          `BUY Take Profit (${tpPrice}) must be above entry (${refPrice}) by at least stop level`,
        );
      }
      if (side === 'SELL' && tpPrice >= refPrice - minStopDistance) {
        throw new ForexBrokerError(
          'INVALID_TP_DIRECTION',
          `SELL Take Profit (${tpPrice}) must be below entry (${refPrice}) by at least stop level`,
        );
      }
    }

    if (slPrice !== null) {
      assertFinitePositive(slPrice, 'INVALID_SL_PRICE');
      if (side === 'BUY' && slPrice >= refPrice - minStopDistance) {
        throw new ForexBrokerError(
          'INVALID_SL_DIRECTION',
          `BUY Stop Loss (${slPrice}) must be below entry (${refPrice}) by at least stop level`,
        );
      }
      if (side === 'SELL' && slPrice <= refPrice + minStopDistance) {
        throw new ForexBrokerError(
          'INVALID_SL_DIRECTION',
          `SELL Stop Loss (${slPrice}) must be above entry (${refPrice}) by at least stop level`,
        );
      }
    }
  }

  placeOrder(
    input: PlaceOrderInput,
    quotes: ReadonlyMap<string, FxQuote>,
    contextGuard?: ContextShockGuardStatus,
  ): { readonly order: FxOrder; readonly position: FxPosition | null } {
    const accountId = input.account_id || DEFAULT_ACCOUNT_ID;
    const account = this.db.getAccount(accountId);
    const instrument = this.db.getInstrument(input.symbol);
    const quote = quotes.get(instrument.symbol);
    if (!quote) {
      throw new ForexBrokerError('NO_QUOTE_AVAILABLE', `No market quote for ${instrument.symbol}`, 404);
    }

    assertFinitePositive(input.lot_size, 'INVALID_LOT_SIZE');
    if (input.lot_size < instrument.min_lot - 1e-9) {
      throw new ForexBrokerError(
        'LOT_BELOW_MINIMUM',
        `Lot size ${input.lot_size} is below minimum ${instrument.min_lot} for ${instrument.display_name}`,
      );
    }

    // Validate Context Shock Guard warning if active
    if (contextGuard?.warning_active && !input.acknowledge_context_warning) {
      throw new ForexBrokerError(
        'CONTEXT_SHOCK_WARNING_REQUIRED',
        `Shock Guard active (${contextGuard.regime}): ${contextGuard.headline_summary}. Acknowledge warning to proceed.`,
        409,
        { context_guard: contextGuard },
      );
    }

    // Enforce side <-> pending order type consistency
    if (
      (input.order_type === 'BUY_LIMIT' || input.order_type === 'BUY_STOP') &&
      input.side !== 'BUY'
    ) {
      throw new ForexBrokerError('ORDER_TYPE_SIDE_MISMATCH', `${input.order_type} requires side=BUY`);
    }
    if (
      (input.order_type === 'SELL_LIMIT' || input.order_type === 'SELL_STOP') &&
      input.side !== 'SELL'
    ) {
      throw new ForexBrokerError('ORDER_TYPE_SIDE_MISMATCH', `${input.order_type} requires side=SELL`);
    }

    const marketEntryRef = input.side === 'BUY' ? quote.ask : quote.bid;
    let entryRef = marketEntryRef;

    if (input.order_type !== 'MARKET') {
      const target = input.limit_or_stop_price;
      if (target === null || target === undefined || !Number.isFinite(target) || target <= 0) {
        throw new ForexBrokerError(
          'PENDING_PRICE_REQUIRED',
          `Pending order ${input.order_type} requires a valid positive trigger price`,
        );
      }
      if (input.order_type === 'BUY_LIMIT' && target >= quote.ask) {
        throw new ForexBrokerError(
          'INVALID_PENDING_PRICE',
          `BUY_LIMIT (${target}) must be strictly below current Ask (${quote.ask})`,
        );
      }
      if (input.order_type === 'SELL_LIMIT' && target <= quote.bid) {
        throw new ForexBrokerError(
          'INVALID_PENDING_PRICE',
          `SELL_LIMIT (${target}) must be strictly above current Bid (${quote.bid})`,
        );
      }
      if (input.order_type === 'BUY_STOP' && target <= quote.ask) {
        throw new ForexBrokerError(
          'INVALID_PENDING_PRICE',
          `BUY_STOP (${target}) must be strictly above current Ask (${quote.ask})`,
        );
      }
      if (input.order_type === 'SELL_STOP' && target >= quote.bid) {
        throw new ForexBrokerError(
          'INVALID_PENDING_PRICE',
          `SELL_STOP (${target}) must be strictly below current Bid (${quote.bid})`,
        );
      }
      entryRef = roundTo(target, instrument.price_precision);
    }

    const tpPrice =
      input.tp_price !== null && input.tp_price !== undefined
        ? roundTo(input.tp_price, instrument.price_precision)
        : null;
    const slPrice =
      input.sl_price !== null && input.sl_price !== undefined
        ? roundTo(input.sl_price, instrument.price_precision)
        : null;

    // Minimum stop level: 0.5x spread (strictly non-zero when spread > 0)
    const minStopDist = Math.max(instrument.pip_size * 0.2, quote.spread_price * 0.25);
    this.validateTpSl(input.side, entryRef, tpPrice, slPrice, minStopDist);

    const fxRates = this.buildFxRateMap(quotes);
    const units = computeUnits(input.lot_size, instrument.contract_size);
    const pipValueUsd = computePipValueUsd(instrument, input.lot_size, entryRef, fxRates);
    const requiredMarginUsd = computeRequiredMarginUsd(
      instrument,
      input.lot_size,
      entryRef,
      account.leverage,
      fxRates,
    );
    const commissionUsd = computeCommissionUsd(instrument, input.lot_size);

    const telemetry = this.getAccountTelemetry(quotes, accountId);
    if (input.order_type === 'MARKET' && requiredMarginUsd > telemetry.free_margin_usd) {
      throw new ForexBrokerError(
        'INSUFFICIENT_FREE_MARGIN',
        `Required margin $${requiredMarginUsd.toFixed(2)} exceeds free margin $${telemetry.free_margin_usd.toFixed(2)}`,
        400,
      );
    }

    const orderId = this.nextId('ord', input.timestamp_us);
    const isMarket = input.order_type === 'MARKET';
    const marketSlippagePips = isMarket
      ? computeMarketSlippagePips(instrument, account.friction_preset_key, quote.spread_pips)
      : 0;
    const marketFillPrice = isMarket
      ? roundTo(
          input.side === 'BUY'
            ? entryRef + marketSlippagePips * instrument.pip_size
            : Math.max(instrument.pip_size, entryRef - marketSlippagePips * instrument.pip_size),
          instrument.price_precision,
        )
      : null;

    const order: FxOrder = {
      order_id: orderId,
      account_id: accountId,
      symbol: instrument.symbol,
      source_type: input.source_type ?? 'MANUAL',
      signal_id: input.signal_id ?? null,
      side: input.side,
      order_type: input.order_type,
      lot_size: input.lot_size,
      units,
      entry_price_quote: entryRef,
      requested_price: entryRef,
      slippage_pips: marketSlippagePips,
      spread_pips: quote.spread_pips,
      pip_value_usd: roundTo(pipValueUsd, 6),
      required_margin_usd: requiredMarginUsd,
      tp_price: tpPrice,
      sl_price: slPrice,
      status: isMarket ? 'FILLED' : 'PENDING',
      fill_price: marketFillPrice,
      commission_usd: commissionUsd,
      reject_or_expire_reason: null,
      created_at_us: input.timestamp_us,
      filled_at_us: isMarket ? input.timestamp_us : null,
    };

    this.db.upsertOrder(order);

    if (!isMarket) {
      return { order, position: null };
    }

    const position = this.openPositionFromOrder(
      order,
      marketFillPrice ?? entryRef,
      input.timestamp_us,
      contextGuard?.regime ?? 'NORMAL_RISK',
    );
    return { order, position };
  }

  private openPositionFromOrder(
    order: FxOrder,
    fillPrice: number,
    timestampUs: number,
    contextRegime: string,
  ): FxPosition {
    const account = this.db.getAccount(order.account_id);
    const instrument = this.db.getInstrument(order.symbol);

    const position: FxPosition = {
      position_id: this.nextId('pos', timestampUs),
      account_id: order.account_id,
      symbol: order.symbol,
      entry_order_id: order.order_id,
      experiment_run_id: null,
      side: order.side,
      lot_size: order.lot_size,
      units: order.units,
      pip_size: instrument.pip_size,
      pip_value_usd: order.pip_value_usd,
      open_price: roundTo(fillPrice, instrument.price_precision),
      margin_locked_usd: order.required_margin_usd,
      tp_price: order.tp_price,
      sl_price: order.sl_price,
      status: 'OPEN',
      close_price: null,
      close_reason: null,
      realized_pips: null,
      gross_pnl_usd: null,
      commission_usd: order.commission_usd,
      accrued_swap_usd: 0,
      net_pnl_usd: null,
      intrabar_policy_note: null,
      opened_at_us: timestampUs,
      closed_at_us: null,
      last_swap_eval_us: timestampUs,
    };

    this.db.upsertPosition(position);

    const session = detectActiveUtcSessions(timestampUs).primary_session;
    this.db.upsertJournalNote({
      note_id: this.nextId('jrn', timestampUs),
      position_id: position.position_id,
      trading_session: session,
      setup_tag: order.source_type === 'AUTO_SIGNAL' ? 'QUANTFORGE_SIGNAL' : 'MANUAL_FX',
      emotion_tag: 'DISCIPLINED',
      aligned_with_quantforge_signal: order.source_type === 'AUTO_SIGNAL',
      context_regime_at_entry: contextRegime,
      notes_text: '',
      updated_at_us: timestampUs,
    });

    this.syncUsedMargin(account.account_id, timestampUs);
    return position;
  }

  modifyPendingOrder(
    orderId: string,
    patch: { readonly entry_price_quote?: number; readonly tp_price?: number | null; readonly sl_price?: number | null },
    quotes: ReadonlyMap<string, FxQuote>,
  ): FxOrder {
    const order = this.db.getOrder(orderId);
    if (!order) throw new ForexBrokerError('ORDER_NOT_FOUND', `Order ${orderId} not found`, 404);
    if (order.status !== 'PENDING') {
      throw new ForexBrokerError('ORDER_NOT_PENDING', `Only PENDING orders can be modified`);
    }

    const inst = this.db.getInstrument(order.symbol);
    const quote = quotes.get(order.symbol);
    if (!quote) throw new ForexBrokerError('NO_QUOTE_AVAILABLE', `No quote for ${order.symbol}`, 404);

    const nextEntry =
      patch.entry_price_quote !== undefined
        ? roundTo(patch.entry_price_quote, inst.price_precision)
        : order.entry_price_quote;
    const nextTp = patch.tp_price !== undefined ? patch.tp_price : order.tp_price;
    const nextSl = patch.sl_price !== undefined ? patch.sl_price : order.sl_price;

    if (order.order_type === 'BUY_LIMIT' && nextEntry >= quote.ask) {
      throw new ForexBrokerError('INVALID_PENDING_PRICE', 'BUY_LIMIT must remain below Ask');
    }
    if (order.order_type === 'SELL_LIMIT' && nextEntry <= quote.bid) {
      throw new ForexBrokerError('INVALID_PENDING_PRICE', 'SELL_LIMIT must remain above Bid');
    }
    if (order.order_type === 'BUY_STOP' && nextEntry <= quote.ask) {
      throw new ForexBrokerError('INVALID_PENDING_PRICE', 'BUY_STOP must remain above Ask');
    }
    if (order.order_type === 'SELL_STOP' && nextEntry >= quote.bid) {
      throw new ForexBrokerError('INVALID_PENDING_PRICE', 'SELL_STOP must remain below Bid');
    }

    this.validateTpSl(order.side, nextEntry, nextTp, nextSl, inst.pip_size * 0.2);

    const updated: FxOrder = {
      ...order,
      entry_price_quote: nextEntry,
      tp_price: nextTp !== null ? roundTo(nextTp, inst.price_precision) : null,
      sl_price: nextSl !== null ? roundTo(nextSl, inst.price_precision) : null,
    };
    this.db.upsertOrder(updated);
    return updated;
  }

  cancelPendingOrder(orderId: string): FxOrder {
    const order = this.db.getOrder(orderId);
    if (!order) throw new ForexBrokerError('ORDER_NOT_FOUND', `Order ${orderId} not found`, 404);
    if (order.status !== 'PENDING') {
      throw new ForexBrokerError('ORDER_NOT_PENDING', `Order ${orderId} is already ${order.status}`);
    }
    const updated: FxOrder = {
      ...order,
      status: 'CANCELLED',
      reject_or_expire_reason: 'CANCELLED_BY_USER',
    };
    this.db.upsertOrder(updated);
    return updated;
  }

  modifyPositionTpSl(
    positionId: string,
    tpPrice: number | null,
    slPrice: number | null,
    quotes: ReadonlyMap<string, FxQuote>,
  ): FxPosition {
    const pos = this.db.getPosition(positionId);
    if (!pos) throw new ForexBrokerError('POSITION_NOT_FOUND', `Position ${positionId} not found`, 404);
    if (pos.status !== 'OPEN') {
      throw new ForexBrokerError('POSITION_NOT_OPEN', `Position ${positionId} is closed`);
    }

    const inst = this.db.getInstrument(pos.symbol);
    const quote = quotes.get(pos.symbol);
    if (!quote) throw new ForexBrokerError('NO_QUOTE_AVAILABLE', `No quote for ${pos.symbol}`, 404);

    // TP/SL on an open position is validated against current exit quote (Bid for BUY, Ask for SELL)
    const liveExitRef = pos.side === 'BUY' ? quote.bid : quote.ask;
    const minStop = inst.pip_size * 0.2;
    this.validateTpSl(pos.side, liveExitRef, tpPrice, slPrice, minStop);

    const updated: FxPosition = {
      ...pos,
      tp_price: tpPrice !== null ? roundTo(tpPrice, inst.price_precision) : null,
      sl_price: slPrice !== null ? roundTo(slPrice, inst.price_precision) : null,
    };
    this.db.upsertPosition(updated);
    return updated;
  }

  setBreakEven(positionId: string, quotes: ReadonlyMap<string, FxQuote>): FxPosition {
    const pos = this.db.getPosition(positionId);
    if (!pos) throw new ForexBrokerError('POSITION_NOT_FOUND', `Position ${positionId} not found`, 404);
    if (pos.status !== 'OPEN') {
      throw new ForexBrokerError('POSITION_NOT_OPEN', `Position ${positionId} is already closed`);
    }
    const inst = this.db.getInstrument(pos.symbol);
    const quote = quotes.get(pos.symbol);
    if (!quote) throw new ForexBrokerError('NO_QUOTE_AVAILABLE', `No quote for ${pos.symbol}`, 404);

    const bepPrice = computeBreakEvenPrice(pos, inst);
    const exitPrice = pos.side === 'BUY' ? quote.bid : quote.ask;

    if (pos.side === 'BUY' && exitPrice <= bepPrice) {
      throw new ForexBrokerError(
        'BEP_NOT_IN_PROFIT',
        `Cannot set Break Even (${bepPrice}) while current Bid (${exitPrice}) is not above BEP`,
      );
    }
    if (pos.side === 'SELL' && exitPrice >= bepPrice) {
      throw new ForexBrokerError(
        'BEP_NOT_IN_PROFIT',
        `Cannot set Break Even (${bepPrice}) while current Ask (${exitPrice}) is not below BEP`,
      );
    }

    const updated: FxPosition = { ...pos, sl_price: bepPrice };
    this.db.upsertPosition(updated);
    return updated;
  }

  partialClosePosition(
    positionId: string,
    closeLot: number,
    quotes: ReadonlyMap<string, FxQuote>,
    timestampUs: number,
  ): { readonly remaining: FxPosition; readonly closed_slice: FxPosition } {
    const pos = this.db.getPosition(positionId);
    if (!pos) throw new ForexBrokerError('POSITION_NOT_FOUND', `Position ${positionId} not found`, 404);
    if (pos.status !== 'OPEN') {
      throw new ForexBrokerError('POSITION_NOT_OPEN', `Position ${positionId} is closed`);
    }

    const inst = this.db.getInstrument(pos.symbol);
    const quote = quotes.get(pos.symbol);
    if (!quote) throw new ForexBrokerError('NO_QUOTE_AVAILABLE', `No quote for ${pos.symbol}`, 404);

    assertFinitePositive(closeLot, 'INVALID_PARTIAL_CLOSE_LOT');
    if (closeLot >= pos.lot_size - 1e-9) {
      throw new ForexBrokerError(
        'PARTIAL_LOT_TOO_LARGE',
        `Partial close lot (${closeLot}) must be strictly smaller than open lot (${pos.lot_size}). Use Close Position instead.`,
      );
    }
    if (pos.lot_size - closeLot < inst.min_lot - 1e-9) {
      throw new ForexBrokerError(
        'REMAINING_LOT_BELOW_MIN',
        `Remaining lot after partial close would be below minimum ${inst.min_lot}`,
      );
    }

    const fraction = closeLot / pos.lot_size;
    const closePrice = pos.side === 'BUY' ? quote.bid : quote.ask;
    const fxRates = this.buildFxRateMap(quotes);
    const realizedPips = computePricePips(pos.side, pos.open_price, closePrice, pos.pip_size);
    const slicePipValue = computePipValueUsd(inst, closeLot, closePrice, fxRates);
    const grossPnl = realizedPips * slicePipValue;
    const sliceCommission = roundTo(pos.commission_usd * fraction, 4);
    const sliceSwap = roundTo(pos.accrued_swap_usd * fraction, 4);
    const netPnl = roundTo(grossPnl - sliceCommission + sliceSwap, 2);

    const closedSlice: FxPosition = {
      ...pos,
      position_id: this.nextId('pos-part', timestampUs),
      lot_size: roundTo(closeLot, 4),
      units: computeUnits(closeLot, inst.contract_size),
      pip_value_usd: roundTo(slicePipValue, 6),
      margin_locked_usd: roundTo(pos.margin_locked_usd * fraction, 4),
      status: 'CLOSED',
      close_price: roundTo(closePrice, inst.price_precision),
      close_reason: 'PARTIAL_CLOSE',
      realized_pips: roundTo(realizedPips, 2),
      gross_pnl_usd: roundTo(grossPnl, 2),
      commission_usd: sliceCommission,
      accrued_swap_usd: sliceSwap,
      net_pnl_usd: netPnl,
      closed_at_us: timestampUs,
    };

    const remainingLot = roundTo(pos.lot_size - closeLot, 4);
    const remaining: FxPosition = {
      ...pos,
      lot_size: remainingLot,
      units: computeUnits(remainingLot, inst.contract_size),
      pip_value_usd: roundTo(pos.pip_value_usd * (1 - fraction), 6),
      margin_locked_usd: roundTo(pos.margin_locked_usd * (1 - fraction), 4),
      commission_usd: roundTo(pos.commission_usd - sliceCommission, 4),
      accrued_swap_usd: roundTo(pos.accrued_swap_usd - sliceSwap, 4),
    };

    this.db.upsertPosition(closedSlice);
    this.db.upsertPosition(remaining);

    const acct = this.db.getAccount(pos.account_id);
    this.db.updateAccount({
      ...acct,
      balance_usd: roundTo(acct.balance_usd + netPnl, 2),
      updated_at_us: timestampUs,
    });
    this.syncUsedMargin(pos.account_id, timestampUs);

    return { remaining, closed_slice: closedSlice };
  }

  closePosition(
    positionId: string,
    closeReason: ForexCloseReason,
    quotes: ReadonlyMap<string, FxQuote>,
    timestampUs: number,
    explicitClosePrice?: number,
    intrabarPolicyNote?: string | null,
  ): FxPosition {
    const pos = this.db.getPosition(positionId);
    if (!pos) throw new ForexBrokerError('POSITION_NOT_FOUND', `Position ${positionId} not found`, 404);
    if (pos.status !== 'OPEN') {
      throw new ForexBrokerError('POSITION_NOT_OPEN', `Position ${positionId} is already closed`);
    }

    const inst = this.db.getInstrument(pos.symbol);
    const quote = quotes.get(pos.symbol);
    const closePrice =
      explicitClosePrice !== undefined
        ? roundTo(explicitClosePrice, inst.price_precision)
        : quote
          ? pos.side === 'BUY'
            ? quote.bid
            : quote.ask
          : pos.open_price;

    const fxRates = this.buildFxRateMap(quotes);
    const realizedPips = computePricePips(pos.side, pos.open_price, closePrice, pos.pip_size);
    const closePipValue = computePipValueUsd(inst, pos.lot_size, closePrice, fxRates);
    const grossPnl = realizedPips * closePipValue;
    const netPnl = roundTo(grossPnl - pos.commission_usd + pos.accrued_swap_usd, 2);

    const closed: FxPosition = {
      ...pos,
      status: 'CLOSED',
      close_price: closePrice,
      close_reason: closeReason,
      realized_pips: roundTo(realizedPips, 2),
      gross_pnl_usd: roundTo(grossPnl, 2),
      net_pnl_usd: netPnl,
      intrabar_policy_note: intrabarPolicyNote ?? pos.intrabar_policy_note,
      closed_at_us: timestampUs,
    };

    this.db.upsertPosition(closed);

    const acct = this.db.getAccount(pos.account_id);
    this.db.updateAccount({
      ...acct,
      balance_usd: roundTo(acct.balance_usd + netPnl, 2),
      updated_at_us: timestampUs,
    });
    this.syncUsedMargin(pos.account_id, timestampUs);

    return closed;
  }

  closeAllPositions(
    quotes: ReadonlyMap<string, FxQuote>,
    timestampUs: number,
    accountId = DEFAULT_ACCOUNT_ID,
  ): FxPosition[] {
    const open = this.db.listPositions(accountId, 'OPEN');
    return open.map((p) => this.closePosition(p.position_id, 'MANUAL_CLOSE', quotes, timestampUs));
  }

  cancelAllPendingOrders(accountId = DEFAULT_ACCOUNT_ID): FxOrder[] {
    const pending = this.db.listOrders(accountId, 'PENDING');
    return pending.map((o) => this.cancelPendingOrder(o.order_id));
  }

  /**
   * Bulk Operations for dedicated Positions & Portfolio page (MT5 / cTrader style):
   * - CLOSE_ALL: close all open positions
   * - CLOSE_PROFITABLE: close only open positions with floating_pnl_usd > 0
   * - CLOSE_LOSING: close only open positions with floating_pnl_usd < 0
   * - CLOSE_SELECTED: close explicitly selected position_ids
   * - SET_ALL_BEP: move SL to Break-Even for every open position currently in profit above BEP
   */
  bulkOperatePositions(
    action: 'CLOSE_ALL' | 'CLOSE_PROFITABLE' | 'CLOSE_LOSING' | 'SET_ALL_BEP' | 'CLOSE_SELECTED',
    quotes: ReadonlyMap<string, FxQuote>,
    timestampUs: number,
    positionIds?: readonly string[],
    accountId = DEFAULT_ACCOUNT_ID,
  ): {
    readonly affected_count: number;
    readonly skipped_count: number;
    readonly closed_positions: FxPosition[];
    readonly updated_positions: FxPosition[];
  } {
    const liveOpen = this.getLiveOpenPositions(quotes, accountId);
    const idSet = positionIds ? new Set(positionIds) : null;
    const closed: FxPosition[] = [];
    const updated: FxPosition[] = [];
    let skipped = 0;

    if (action === 'SET_ALL_BEP') {
      const targets = idSet ? liveOpen.filter((p) => idSet.has(p.position_id)) : liveOpen;
      for (const pos of targets) {
        try {
          updated.push(this.setBreakEven(pos.position_id, quotes));
        } catch {
          skipped++;
        }
      }
      return { affected_count: updated.length, skipped_count: skipped, closed_positions: closed, updated_positions: updated };
    }

    let targets = liveOpen;
    if (action === 'CLOSE_PROFITABLE') {
      targets = liveOpen.filter((p) => p.floating_pnl_usd > 0);
    } else if (action === 'CLOSE_LOSING') {
      targets = liveOpen.filter((p) => p.floating_pnl_usd < 0);
    } else if (action === 'CLOSE_SELECTED') {
      targets = idSet ? liveOpen.filter((p) => idSet.has(p.position_id)) : [];
    }

    for (const pos of targets) {
      closed.push(this.closePosition(pos.position_id, 'MANUAL_CLOSE', quotes, timestampUs));
    }

    return {
      affected_count: closed.length,
      skipped_count: liveOpen.length - targets.length,
      closed_positions: closed,
      updated_positions: updated,
    };
  }

  /**
   * 6-Step Deterministic Bar / Tick Evaluator:
   * 1. Pending Order Triggers (BUY_LIMIT, SELL_LIMIT, BUY_STOP, SELL_STOP) + Gap Fill
   * 2. Overnight Rollover Swap (22:00 UTC + Triple-Swap Wednesday)
   * 3. Asymmetric Bid/Ask TP & SL Evaluation + SL_FIRST_CONSERVATIVE Intra-Bar Collision Rule
   * 4. Mark-to-Market Equity & Margin Level Check
   * 5. Auto Stop-Out (<= stop_out_pct, closing largest losing position first)
   * 6. Emit structured audit events
   */
  evaluateMarketBar(
    bar: ReplayOhlcBar,
    quotes: ReadonlyMap<string, FxQuote>,
    accountId = DEFAULT_ACCOUNT_ID,
  ): EvaluationEvent[] {
    const events: EvaluationEvent[] = [];
    const inst = this.db.getInstrument(bar.symbol);
    const spread = Math.max(0, bar.spread_price);

    // Bid OHLC = bar OHLC; Ask OHLC = Bid OHLC + spread
    const openBid = bar.open;
    const highBid = bar.high;
    const lowBid = bar.low;
    const openAsk = bar.open + spread;
    const highAsk = bar.high + spread;
    const lowAsk = bar.low + spread;

    // STEP 1: Evaluate PENDING orders for this symbol
    const pendingOrders = this.db
      .listOrders(accountId, 'PENDING')
      .filter((o) => o.symbol === bar.symbol);

    for (const order of pendingOrders) {
      let triggered = false;
      let fillPrice = order.entry_price_quote;

      if (order.order_type === 'BUY_LIMIT' && lowAsk <= order.entry_price_quote) {
        triggered = true;
        fillPrice = Math.min(openAsk, order.entry_price_quote);
      } else if (order.order_type === 'SELL_LIMIT' && highBid >= order.entry_price_quote) {
        triggered = true;
        fillPrice = Math.max(openBid, order.entry_price_quote);
      } else if (order.order_type === 'BUY_STOP' && highAsk >= order.entry_price_quote) {
        triggered = true;
        fillPrice = Math.max(openAsk, order.entry_price_quote); // realistic gap slippage!
      } else if (order.order_type === 'SELL_STOP' && lowBid <= order.entry_price_quote) {
        triggered = true;
        fillPrice = Math.min(openBid, order.entry_price_quote); // realistic gap slippage!
      }

      if (!triggered) continue;

      const telemetry = this.getAccountTelemetry(quotes, accountId);
      if (order.required_margin_usd > telemetry.free_margin_usd) {
        const expired: FxOrder = {
          ...order,
          status: 'EXPIRED',
          reject_or_expire_reason: 'INSUFFICIENT_MARGIN_AT_TRIGGER',
        };
        this.db.upsertOrder(expired);
        events.push({
          event_type: 'ORDER_EXPIRED',
          symbol: order.symbol,
          entity_id: order.order_id,
          message: `${order.order_type} ${order.symbol} expired at trigger: insufficient free margin`,
          timestamp_us: bar.timestamp_us,
        });
        continue;
      }

      const filledPriceRounded = roundTo(fillPrice, inst.price_precision);
      const pendingSlipPips = roundTo(
        Math.abs(filledPriceRounded - order.entry_price_quote) / inst.pip_size,
        2,
      );
      const filledOrder: FxOrder = {
        ...order,
        status: 'FILLED',
        fill_price: filledPriceRounded,
        slippage_pips: pendingSlipPips,
        filled_at_us: bar.timestamp_us,
      };
      this.db.upsertOrder(filledOrder);
      const openedPos = this.openPositionFromOrder(
        filledOrder,
        fillPrice,
        bar.timestamp_us,
        'NORMAL_RISK',
      );
      events.push({
        event_type: 'ORDER_FILLED',
        symbol: order.symbol,
        entity_id: openedPos.position_id,
        message: `${order.order_type} ${order.lot_size} lot ${inst.display_name} filled @ ${filledOrder.fill_price}`,
        timestamp_us: bar.timestamp_us,
      });
    }

    // STEP 2 & 3: Swap rollover + Asymmetric Bid/Ask TP/SL check on OPEN positions for this symbol
    const openForSymbol = this.db
      .listPositions(accountId, 'OPEN')
      .filter((p) => p.symbol === bar.symbol);

    for (const pos of openForSymbol) {
      let currentPos = pos;

      // STEP 2: Overnight Rollover Swap (22:00 UTC + Triple-Swap Wednesday)
      const rollover = countRolloverSwapDays(
        currentPos.last_swap_eval_us,
        bar.timestamp_us,
        22,
        inst.triple_swap_weekday,
      );
      if (rollover.swap_days > 0) {
        const swapDelta = computeSwapUsd(
          inst,
          currentPos.side,
          rollover.swap_days,
          currentPos.pip_value_usd,
        );
        currentPos = {
          ...currentPos,
          accrued_swap_usd: roundTo(currentPos.accrued_swap_usd + swapDelta, 4),
          last_swap_eval_us: bar.timestamp_us,
        };
        this.db.upsertPosition(currentPos);
        if (swapDelta !== 0) {
          events.push({
            event_type: 'SWAP_CHARGED',
            symbol: currentPos.symbol,
            entity_id: currentPos.position_id,
            message: `Rollover swap (${rollover.swap_days}d) ${swapDelta >= 0 ? '+' : ''}$${swapDelta.toFixed(2)} on ${inst.display_name}`,
            timestamp_us: bar.timestamp_us,
          });
        }
      }

      // STEP 3: Asymmetric Bid/Ask TP & SL check
      let slHit = false;
      let tpHit = false;
      let slFill = 0;
      let tpFill = 0;

      if (currentPos.side === 'BUY') {
        // BUY closes on BID
        if (currentPos.sl_price !== null && lowBid <= currentPos.sl_price) {
          slHit = true;
          slFill = Math.min(openBid, currentPos.sl_price);
        }
        if (currentPos.tp_price !== null && highBid >= currentPos.tp_price) {
          tpHit = true;
          tpFill = Math.max(openBid, currentPos.tp_price);
        }
      } else {
        // SELL closes on ASK
        if (currentPos.sl_price !== null && highAsk >= currentPos.sl_price) {
          slHit = true;
          slFill = Math.max(openAsk, currentPos.sl_price);
        }
        if (currentPos.tp_price !== null && lowAsk <= currentPos.tp_price) {
          tpHit = true;
          tpFill = Math.min(openAsk, currentPos.tp_price);
        }
      }

      if (slHit && tpHit) {
        // Strict anti-optimism rule: SL ALWAYS wins same-bar collision
        const closed = this.closePosition(
          currentPos.position_id,
          'SL_HIT',
          quotes,
          bar.timestamp_us,
          slFill,
          'SL_FIRST_CONSERVATIVE',
        );
        events.push({
          event_type: 'POSITION_CLOSED',
          symbol: closed.symbol,
          entity_id: closed.position_id,
          close_reason: 'SL_HIT',
          net_pnl_usd: closed.net_pnl_usd ?? 0,
          realized_pips: closed.realized_pips ?? 0,
          message: `SL HIT (same-bar SL-first conservative) on ${inst.display_name}: ${closed.net_pnl_usd?.toFixed(2)} USD`,
          timestamp_us: bar.timestamp_us,
        });
      } else if (slHit) {
        const closed = this.closePosition(
          currentPos.position_id,
          'SL_HIT',
          quotes,
          bar.timestamp_us,
          slFill,
        );
        events.push({
          event_type: 'POSITION_CLOSED',
          symbol: closed.symbol,
          entity_id: closed.position_id,
          close_reason: 'SL_HIT',
          net_pnl_usd: closed.net_pnl_usd ?? 0,
          realized_pips: closed.realized_pips ?? 0,
          message: `Stop Loss triggered on ${inst.display_name} @ ${closed.close_price}: ${closed.net_pnl_usd?.toFixed(2)} USD`,
          timestamp_us: bar.timestamp_us,
        });
      } else if (tpHit) {
        const closed = this.closePosition(
          currentPos.position_id,
          'TP_HIT',
          quotes,
          bar.timestamp_us,
          tpFill,
        );
        events.push({
          event_type: 'POSITION_CLOSED',
          symbol: closed.symbol,
          entity_id: closed.position_id,
          close_reason: 'TP_HIT',
          net_pnl_usd: closed.net_pnl_usd ?? 0,
          realized_pips: closed.realized_pips ?? 0,
          message: `Take Profit hit on ${inst.display_name} @ ${closed.close_price}: +$${closed.net_pnl_usd?.toFixed(2)} USD (+${closed.realized_pips?.toFixed(1)} pips)`,
          timestamp_us: bar.timestamp_us,
        });
      }
    }

    // STEP 4 & 5: Margin Call & Auto Stop-Out across entire account
    const acct = this.db.getAccount(accountId);
    let telemetry = this.getAccountTelemetry(quotes, accountId);

    while (
      telemetry.margin_level_pct !== null &&
      telemetry.margin_level_pct <= acct.stop_out_pct
    ) {
      const openLive = this.getLiveOpenPositions(quotes, accountId);
      if (openLive.length === 0) break;

      // Close position with largest unrealized loss first
      openLive.sort((a, b) => a.floating_pnl_usd - b.floating_pnl_usd);
      const worst = openLive[0];
      const closed = this.closePosition(
        worst.position_id,
        'STOP_OUT',
        quotes,
        bar.timestamp_us,
      );
      events.push({
        event_type: 'STOP_OUT',
        symbol: closed.symbol,
        entity_id: closed.position_id,
        close_reason: 'STOP_OUT',
        net_pnl_usd: closed.net_pnl_usd ?? 0,
        realized_pips: closed.realized_pips ?? 0,
        message: `AUTO STOP-OUT (Margin Level ${telemetry.margin_level_pct.toFixed(1)}% <= ${acct.stop_out_pct}%): closed ${closed.symbol} (${closed.net_pnl_usd?.toFixed(2)} USD)`,
        timestamp_us: bar.timestamp_us,
      });
      telemetry = this.getAccountTelemetry(quotes, accountId);
    }

    if (telemetry.margin_call_active && telemetry.margin_level_pct !== null) {
      events.push({
        event_type: 'MARGIN_CALL',
        symbol: bar.symbol,
        entity_id: accountId,
        message: `MARGIN CALL WARNING: Margin Level at ${telemetry.margin_level_pct.toFixed(1)}% (threshold ${acct.margin_call_pct}%)`,
        timestamp_us: bar.timestamp_us,
      });
    }

    return events;
  }

  /**
   * Evaluate a live/online quote transition (prevBid -> currQuote.bid) through the exact
   * same deterministic 6-step engine (Pending Trigger, Swap, Bid/Ask TP/SL, Margin Call, Stop-Out).
   */
  evaluateLiveQuoteTick(
    prevBid: number,
    currQuote: FxQuote,
    quotes: ReadonlyMap<string, FxQuote>,
    accountId = DEFAULT_ACCOUNT_ID,
  ): EvaluationEvent[] {
    const o = Number.isFinite(prevBid) && prevBid > 0 ? prevBid : currQuote.bid;
    const microBar: ReplayOhlcBar = {
      symbol: currQuote.symbol,
      timeframe: '1m',
      start_time_us: Math.max(0, currQuote.timestamp_us - 1_000_000),
      timestamp_us: currQuote.timestamp_us,
      open: o,
      high: Math.max(o, currQuote.bid),
      low: Math.min(o, currQuote.bid),
      close: currQuote.bid,
      volume: 1,
      spread_price: currQuote.spread_price,
    };
    return this.evaluateMarketBar(microBar, quotes, accountId);
  }

  private syncUsedMargin(accountId: string, timestampUs: number): void {
    const acct = this.db.getAccount(accountId);
    const open = this.db.listPositions(accountId, 'OPEN');
    const used = roundTo(
      open.reduce((acc, p) => acc + p.margin_locked_usd, 0),
      4,
    );
    this.db.updateAccount({
      ...acct,
      used_margin_usd: used,
      updated_at_us: timestampUs,
    });
  }
}
