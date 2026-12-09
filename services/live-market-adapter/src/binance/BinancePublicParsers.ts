/**
 * QuantForge Phase 7.5 (Bagian 2) — Pure Offline Binance Public Payload Normalizers.
 *
 * 100% deterministic, zero network calls, zero wall-clock access.
 * Normalizes public REST klines, exchangeInfo, and WebSocket kline/bookTicker/aggTrade
 * messages into strictly validated QuantForge canonical records.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import { deepFreeze } from '@quantforge/signal-engine';
import type {
  BookTickerSpreadSummary,
  ExchangeSymbolRules,
  NormalizedAggTrade,
  NormalizedBookTicker,
  SupportedPublicInterval,
} from '../types.js';

export const INTERVAL_US_MAP: Readonly<Record<SupportedPublicInterval, number>> = Object.freeze({
  '1m': 60_000_000,
  '5m': 300_000_000,
  '15m': 900_000_000,
  '1h': 3_600_000_000,
  '4h': 14_400_000_000,
  '1d': 86_400_000_000,
});

function assertPositiveDecimal(raw: unknown, fieldName: string): { str: string; num: number } {
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    throw new Error(`INVALID_PUBLIC_PAYLOAD: ${fieldName} must be string or number`);
  }
  const str = String(raw).trim();
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`INVALID_PRICE: ${fieldName} must be finite > 0 (received: ${str})`);
  }
  return { str, num };
}

function assertNonNegativeDecimal(raw: unknown, fieldName: string): { str: string; num: number } {
  if (typeof raw !== 'string' && typeof raw !== 'number') {
    throw new Error(`INVALID_PUBLIC_PAYLOAD: ${fieldName} must be string or number`);
  }
  const str = String(raw).trim();
  if (str.length === 0) {
    throw new Error(`INVALID_VOLUME: ${fieldName} must not be empty or whitespace`);
  }
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`INVALID_VOLUME: ${fieldName} must be finite >= 0 (received: ${str})`);
  }
  return { str, num };
}

function assertOhlcBounds(open: number, high: number, low: number, close: number): void {
  if (low > high || open < low || open > high || close < low || close > high) {
    throw new Error(
      `INVALID_OHLC_INVARIANT: O=${open}, H=${high}, L=${low}, C=${close}`,
    );
  }
}

export function formatCanonicalInstrument(binanceSymbol: string): string {
  const s = binanceSymbol.trim().toUpperCase();
  for (const quote of ['USDT', 'USDC', 'FDUSD', 'BTC', 'ETH', 'BNB']) {
    if (s.endsWith(quote) && s.length > quote.length) {
      return `${s.slice(0, s.length - quote.length)}-${quote}`;
    }
  }
  return s;
}

/**
 * Parses Binance public GET /api/v3/klines array into strictly CLOSED CanonicalCandleEvents.
 * Drops any trailing candle whose close_time_ms >= serverTimeMs (unclosed live bar) so partial
 * candles NEVER leak into deterministic research or paper execution!
 */
export function parseBinanceKlinesResponse(params: {
  readonly raw_klines: readonly unknown[];
  readonly symbol: string;
  readonly instrument?: string;
  readonly interval: SupportedPublicInterval;
  readonly server_time_ms: number;
  readonly receipt_time_us: number;
  readonly provider_name?: string;
}): {
  readonly candles: readonly Readonly<CanonicalCandleEvent>[];
  readonly dropped_unclosed: number;
} {
  if (!Object.prototype.hasOwnProperty.call(INTERVAL_US_MAP, params.interval)) {
    throw new Error(`UNSUPPORTED_INTERVAL: "${String(params.interval)}"`);
  }
  const intervalUs = INTERVAL_US_MAP[params.interval];
  const instrument = params.instrument ?? formatCanonicalInstrument(params.symbol);
  const provider = params.provider_name ?? 'binance-public-rest';

  const candles: Readonly<CanonicalCandleEvent>[] = [];
  let droppedUnclosed = 0;
  let prevStartUs: number | null = null;

  for (let i = 0; i < params.raw_klines.length; i++) {
    const row = params.raw_klines[i];
    if (!Array.isArray(row) || row.length < 9) {
      throw new Error(`INVALID_KLINE_ROW: expected array of >= 9 elements at index ${i}`);
    }

    const openTimeMs = Number(row[0]);
    const closeTimeMs = Number(row[6]);
    if (!Number.isSafeInteger(openTimeMs) || !Number.isSafeInteger(closeTimeMs) || openTimeMs < 0) {
      throw new Error(`INVALID_KLINE_TIMESTAMP: row ${i} open=${row[0]} close=${row[6]}`);
    }

    // Strict closure check against exchange server time: never emit an open in-progress candle!
    if (closeTimeMs >= params.server_time_ms) {
      droppedUnclosed++;
      continue;
    }

    const startTimeUs = openTimeMs * 1_000;
    const endTimeUs = startTimeUs + intervalUs;
    if (prevStartUs !== null && startTimeUs <= prevStartUs) {
      throw new Error(
        `NON_MONOTONIC_KLINE: row ${i} start_time_us (${startTimeUs}) <= previous (${prevStartUs})`,
      );
    }
    prevStartUs = startTimeUs;

    const open = assertPositiveDecimal(row[1], 'open');
    const high = assertPositiveDecimal(row[2], 'high');
    const low = assertPositiveDecimal(row[3], 'low');
    const close = assertPositiveDecimal(row[4], 'close');
    assertOhlcBounds(open.num, high.num, low.num, close.num);

    const volume = assertNonNegativeDecimal(row[5], 'volume');
    const quoteVolume = assertNonNegativeDecimal(row[7], 'quote_volume');
    const tradeCount = Number(row[8]);
    if (!Number.isSafeInteger(tradeCount) || tradeCount < 0) {
      throw new Error(`INVALID_TRADE_COUNT: row ${i} tradeCount=${String(row[8])}`);
    }

    candles.push(
      deepFreeze({
        event_id: `binance_pub_${instrument}_${params.interval}_${startTimeUs}`,
        provider,
        instrument,
        event_type: 'CANDLE' as const,
        timestamps: {
          event_time: endTimeUs,
          receive_time: Math.max(endTimeUs, params.receipt_time_us),
          process_time: Math.max(endTimeUs, params.receipt_time_us),
        },
        is_synthetic: false,
        interval: params.interval,
        start_time: startTimeUs,
        end_time: endTimeUs,
        open: open.str,
        high: high.str,
        low: low.str,
        close: close.str,
        volume: volume.str,
        quote_volume: quoteVolume.str,
        trade_count: tradeCount,
        is_closed: true,
      }),
    );
  }

  return { candles, dropped_unclosed: droppedUnclosed };
}

/** Parses Binance public GET /api/v3/exchangeInfo symbol filters (tick_size, step_size, min_notional). */
export function parseBinanceExchangeInfoSymbol(
  rawJson: unknown,
  targetSymbol: string,
): Readonly<ExchangeSymbolRules> {
  const obj = rawJson as { symbols?: unknown[] };
  if (!obj || !Array.isArray(obj.symbols)) {
    throw new Error('INVALID_EXCHANGE_INFO: missing symbols array');
  }
  const upper = targetSymbol.trim().toUpperCase();
  const sym = obj.symbols.find(
    (s) => typeof s === 'object' && s !== null && (s as { symbol?: string }).symbol === upper,
  ) as
    | {
        symbol: string;
        baseAsset: string;
        quoteAsset: string;
        status: string;
        filters?: { filterType: string; tickSize?: string; stepSize?: string; minNotional?: string }[];
      }
    | undefined;

  if (!sym) {
    throw new Error(`SYMBOL_NOT_FOUND_IN_EXCHANGE_INFO: "${upper}"`);
  }

  const filters = sym.filters ?? [];
  const priceFilter = filters.find((f) => f.filterType === 'PRICE_FILTER');
  const lotFilter = filters.find((f) => f.filterType === 'LOT_SIZE');
  const notionalFilter = filters.find(
    (f) => f.filterType === 'NOTIONAL' || f.filterType === 'MIN_NOTIONAL',
  );

  if (!priceFilter?.tickSize || !lotFilter?.stepSize) {
    throw new Error(`MISSING_SYMBOL_FILTERS: tickSize or stepSize missing for "${upper}"`);
  }

  return deepFreeze({
    symbol: sym.symbol,
    base_asset: sym.baseAsset,
    quote_asset: sym.quoteAsset,
    status: sym.status,
    tick_size: priceFilter.tickSize,
    step_size: lotFilter.stepSize,
    min_notional: notionalFilter?.minNotional ?? null,
  });
}

/**
 * Parses a Binance public WebSocket `<symbol>@kline_<interval>` event.
 * Returns `null` when `k.x !== true` (candle still open/in-progress).
 */
export function parseBinanceWsKline(
  rawMsg: unknown,
  receiptTimestampUs: number,
  providerName = 'binance-public-ws',
): Readonly<CanonicalCandleEvent> | null {
  const msg = rawMsg as {
    e?: string;
    s?: string;
    k?: {
      t: number;
      T: number;
      i: string;
      o: string;
      h: string;
      l: string;
      c: string;
      v: string;
      q: string;
      n: number;
      x: boolean;
    };
  };
  if (!msg || msg.e !== 'kline' || !msg.k) {
    throw new Error('INVALID_WS_KLINE: payload is not a kline event');
  }
  if (msg.k.x !== true) {
    return null; // Strictly ignore unclosed ticks
  }

  const interval = msg.k.i as SupportedPublicInterval;
  if (!Object.prototype.hasOwnProperty.call(INTERVAL_US_MAP, interval)) {
    throw new Error(`UNSUPPORTED_INTERVAL: "${String(msg.k.i)}"`);
  }
  const intervalUs = INTERVAL_US_MAP[interval];

  if (!Number.isSafeInteger(receiptTimestampUs) || receiptTimestampUs < 0) {
    throw new Error(
      `INVALID_WS_KLINE: receiptTimestampUs must be a non-negative safe integer (${String(receiptTimestampUs)})`,
    );
  }
  if (typeof msg.s !== 'string' || msg.s.trim().length === 0) {
    throw new Error(`INVALID_WS_KLINE: missing or empty symbol "${String(msg.s)}"`);
  }
  const openTimeMs = msg.k.t;
  if (
    typeof openTimeMs !== 'number' ||
    !Number.isSafeInteger(openTimeMs) ||
    openTimeMs < 0 ||
    openTimeMs > Math.floor((Number.MAX_SAFE_INTEGER - intervalUs) / 1_000)
  ) {
    throw new Error(`INVALID_WS_KLINE: invalid open time k.t (${String(openTimeMs)})`);
  }
  const tradeCount = msg.k.n;
  if (typeof tradeCount !== 'number' || !Number.isSafeInteger(tradeCount) || tradeCount < 0) {
    throw new Error(`INVALID_WS_KLINE: invalid trade count k.n (${String(tradeCount)})`);
  }

  const startTimeUs = openTimeMs * 1_000;
  const endTimeUs = startTimeUs + intervalUs;
  const open = assertPositiveDecimal(msg.k.o, 'k.o');
  const high = assertPositiveDecimal(msg.k.h, 'k.h');
  const low = assertPositiveDecimal(msg.k.l, 'k.l');
  const close = assertPositiveDecimal(msg.k.c, 'k.c');
  assertOhlcBounds(open.num, high.num, low.num, close.num);
  const vol = assertNonNegativeDecimal(msg.k.v, 'k.v');
  const qVol = assertNonNegativeDecimal(msg.k.q, 'k.q');

  const instrument = formatCanonicalInstrument(msg.s);
  return deepFreeze({
    event_id: `binance_ws_${instrument}_${interval}_${startTimeUs}`,
    provider: providerName,
    instrument,
    event_type: 'CANDLE' as const,
    timestamps: {
      event_time: endTimeUs,
      receive_time: Math.max(endTimeUs, receiptTimestampUs),
      process_time: Math.max(endTimeUs, receiptTimestampUs),
    },
    is_synthetic: false,
    interval,
    start_time: startTimeUs,
    end_time: endTimeUs,
    open: open.str,
    high: high.str,
    low: low.str,
    close: close.str,
    volume: vol.str,
    quote_volume: qVol.str,
    trade_count: msg.k.n,
    is_closed: true,
  });
}

/** Parses a Binance public WebSocket `<symbol>@bookTicker` payload and computes exact spread_bps. */
export function parseBinanceWsBookTicker(
  rawMsg: unknown,
  receiptTimestampUs: number,
): Readonly<NormalizedBookTicker> {
  const msg = rawMsg as { u?: number; s?: string; b?: string; B?: string; a?: string; A?: string };
  if (!msg || typeof msg.s !== 'string' || !Number.isSafeInteger(msg.u)) {
    throw new Error('INVALID_WS_BOOK_TICKER: missing symbol or update_id');
  }
  const bid = assertPositiveDecimal(msg.b, 'b');
  const ask = assertPositiveDecimal(msg.a, 'a');
  const bidQty = assertNonNegativeDecimal(msg.B, 'B');
  const askQty = assertNonNegativeDecimal(msg.A, 'A');
  if (ask.num < bid.num) {
    throw new Error(`CROSSED_BOOK_TICKER: ask (${ask.num}) < bid (${bid.num})`);
  }
  const mid = (bid.num + ask.num) / 2;
  const spreadBps = ((ask.num - bid.num) / mid) * 10_000;

  return deepFreeze({
    symbol: msg.s.toUpperCase(),
    update_id: msg.u!,
    best_bid: bid.num,
    best_bid_qty: bidQty.num,
    best_ask: ask.num,
    best_ask_qty: askQty.num,
    mid_price: mid,
    spread_bps: Object.is(spreadBps, -0) ? 0 : spreadBps,
    receipt_timestamp_us: receiptTimestampUs,
  });
}

/** Parses a Binance public WebSocket `<symbol>@aggTrade` payload. */
export function parseBinanceWsAggTrade(
  rawMsg: unknown,
  receiptTimestampUs: number,
): Readonly<NormalizedAggTrade> {
  const msg = rawMsg as {
    e?: string;
    s?: string;
    a?: number;
    p?: string;
    q?: string;
    T?: number;
    m?: boolean;
  };
  if (!msg || msg.e !== 'aggTrade' || typeof msg.s !== 'string' || !Number.isSafeInteger(msg.a)) {
    throw new Error('INVALID_WS_AGG_TRADE: payload is not a valid aggTrade event');
  }
  const price = assertPositiveDecimal(msg.p, 'p');
  const qty = assertPositiveDecimal(msg.q, 'q');
  const tradeTsMs = Number(msg.T);
  if (!Number.isSafeInteger(tradeTsMs) || tradeTsMs < 0) {
    throw new Error(`INVALID_WS_AGG_TRADE: invalid trade timestamp ${String(msg.T)}`);
  }

  return deepFreeze({
    symbol: msg.s.toUpperCase(),
    agg_trade_id: msg.a!,
    price: price.num,
    quantity: qty.num,
    trade_timestamp_us: tradeTsMs * 1_000,
    receipt_timestamp_us: receiptTimestampUs,
    is_buyer_maker: Boolean(msg.m),
  });
}

/** Aggregates spread samples into min, median, p95, and max spread_bps deterministically. */
export function summarizeBookTickerSpreads(
  symbol: string,
  samples: readonly Readonly<NormalizedBookTicker>[],
): Readonly<BookTickerSpreadSummary> {
  if (samples.length === 0) {
    return deepFreeze({
      symbol: symbol.toUpperCase(),
      sample_count: 0,
      min_spread_bps: null,
      median_spread_bps: null,
      p95_spread_bps: null,
      max_spread_bps: null,
    });
  }
  const sorted = samples.map((s) => s.spread_bps).sort((a, b) => a - b);
  const n = sorted.length;
  const median =
    n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const p95Idx = Math.min(n - 1, Math.floor(0.95 * (n - 1)));

  return deepFreeze({
    symbol: symbol.toUpperCase(),
    sample_count: n,
    min_spread_bps: sorted[0],
    median_spread_bps: median,
    p95_spread_bps: sorted[p95Idx],
    max_spread_bps: sorted[n - 1],
  });
}
