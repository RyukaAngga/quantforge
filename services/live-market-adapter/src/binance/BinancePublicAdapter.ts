/**
 * QuantForge Phase 7.5 (Bagian 2) — BinancePublicAdapter (READ-ONLY PUBLIC ENDPOINTS ONLY).
 *
 * Implements the 5 strictly public, zero-credential market-data endpoints modeled on
 * RyukaAngga/binance-connector-js:
 *  1. GET /api/v3/time                 (Clock skew calibration recorded once per intake session)
 *  2. GET /api/v3/exchangeInfo         (Symbol tick/step/notional metadata)
 *  3. GET /api/v3/klines               (Historical warm-up closed candles)
 *  4. WS <symbol>@kline_<interval>     (Closed realtime candles only, k.x === true)
 *  5. WS <symbol>@bookTicker & aggTrade (Live spread bps calibration & order-flow telemetry)
 *
 * SECURITY BOUNDARY:
 *  - ZERO credentials, ZERO signatures, ZERO execution/account/wallet pathways.
 *  - Optional external adapter ONLY; deterministic core engines remain 100% offline-capable.
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';
import {
  canonicalSerialize,
  deepFreeze,
  sha256Hex,
} from '@quantforge/signal-engine';
import type {
  BookTickerSpreadSummary,
  ClockSkewCalibration,
  ExchangeSymbolRules,
  HistoricalKlineFetchResult,
  NormalizedBookTicker,
  PublicIntakeSessionMetadata,
  PublicMarketDataAdapter,
  PublicStreamHandle,
  SupportedPublicInterval,
} from '../types.js';
import {
  INTERVAL_US_MAP,
  formatCanonicalInstrument,
  parseBinanceExchangeInfoSymbol,
  parseBinanceKlinesResponse,
  parseBinanceWsBookTicker,
  parseBinanceWsKline,
  summarizeBookTickerSpreads,
} from './BinancePublicParsers.js';

export type FetchLike = (
  url: string,
  init?: { readonly headers?: Record<string, string> },
) => Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }>;

export interface BinancePublicAdapterOptions {
  /** Base REST URL (default: https://data-api.binance.vision — official public market-data mirror). */
  readonly rest_base_url?: string;
  /** Base WebSocket URL (default: wss://data-stream.binance.vision/ws). */
  readonly ws_base_url?: string;
  /** Optional injectable fetch implementation for 100% offline deterministic tests. */
  readonly fetch_fn?: FetchLike;
  /** Optional injectable session-boundary clock (ms) for deterministic testing. */
  readonly session_clock_ms_fn?: () => number;
}

const DEFAULT_REST_BASE = 'https://data-api.binance.vision';
const DEFAULT_WS_BASE = 'wss://data-stream.binance.vision/ws';

const SURVIVORSHIP_NOTICE =
  'Live public exchange data reflects currently active liquid symbols only (survivorship-bias aware). Use for empirical operational & stress validation, NOT as a replacement for preregistered walk-forward datasets.';

export class BinancePublicAdapter implements PublicMarketDataAdapter {
  public readonly provider_name = 'binance-public-readonly';

  private readonly restBaseUrl: string;
  private readonly wsBaseUrl: string;
  private readonly fetchFn: FetchLike;
  private readonly clockMsFn: () => number;

  constructor(options?: BinancePublicAdapterOptions) {
    this.restBaseUrl = (options?.rest_base_url ?? DEFAULT_REST_BASE).replace(/\/+$/, '');
    this.wsBaseUrl = (options?.ws_base_url ?? DEFAULT_WS_BASE).replace(/\/+$/, '');
    this.fetchFn =
      options?.fetch_fn ??
      ((url, init) => globalThis.fetch(url, init) as ReturnType<FetchLike>);
    this.clockMsFn = options?.session_clock_ms_fn ?? (() => Date.now());
  }

  private async getPublicJson(pathAndQuery: string): Promise<unknown> {
    if (!pathAndQuery.startsWith('/api/v3/')) {
      throw new Error(`BLOCKED_ENDPOINT: only public /api/v3/ paths are allowed (${pathAndQuery})`);
    }
    const url = `${this.restBaseUrl}${pathAndQuery}`;
    const res = await this.fetchFn(url, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`BINANCE_PUBLIC_HTTP_ERROR: HTTP ${res.status} on ${pathAndQuery}`);
    }
    return res.json();
  }

  /**
   * Calibrates exchange server time vs local machine receipt time ONCE per intake session
   * via GET /api/v3/time so clock offset is explicitly preserved in local artifacts.
   */
  public async calibrateClockSkew(): Promise<Readonly<ClockSkewCalibration>> {
    const tBeforeMs = this.clockMsFn();
    const body = (await this.getPublicJson('/api/v3/time')) as { serverTime?: number };
    const tAfterMs = this.clockMsFn();

    const serverTimeMs = Number(body?.serverTime);
    if (!Number.isSafeInteger(serverTimeMs) || serverTimeMs <= 0) {
      throw new Error(`INVALID_SERVER_TIME: unexpected /api/v3/time payload`);
    }

    const rttMs = Math.max(0, tAfterMs - tBeforeMs);
    const localMidMs = Math.round(tBeforeMs + rttMs / 2);
    const offsetMs = serverTimeMs - localMidMs;

    return deepFreeze({
      server_time_ms: serverTimeMs,
      local_receipt_time_ms: tAfterMs,
      clock_offset_ms: offsetMs,
      round_trip_latency_ms: rttMs,
    });
  }

  public async fetchExchangeSymbolRules(symbol: string): Promise<Readonly<ExchangeSymbolRules>> {
    const clean = symbol.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,20}$/.test(clean)) {
      throw new Error(`INVALID_SYMBOL: "${symbol}"`);
    }
    const raw = await this.getPublicJson(`/api/v3/exchangeInfo?symbol=${clean}`);
    return parseBinanceExchangeInfoSymbol(raw, clean);
  }

  public async fetchHistoricalKlines(params: {
    readonly symbol: string;
    readonly instrument?: string;
    readonly interval: SupportedPublicInterval;
    readonly limit?: number;
    readonly start_time_ms?: number;
    readonly end_time_ms?: number;
  }): Promise<Readonly<HistoricalKlineFetchResult>> {
    const cleanSym = params.symbol.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,20}$/.test(cleanSym)) {
      throw new Error(`INVALID_SYMBOL: "${params.symbol}"`);
    }
    const limit = params.limit ?? 500;
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      throw new Error(`INVALID_KLINE_LIMIT: limit must be an integer in [1, 1000] (${String(limit)})`);
    }

    if (!Object.prototype.hasOwnProperty.call(INTERVAL_US_MAP, params.interval)) {
      throw new Error(`UNSUPPORTED_INTERVAL: "${String(params.interval)}"`);
    }
    if (
      params.start_time_ms !== undefined &&
      (!Number.isSafeInteger(params.start_time_ms) || params.start_time_ms < 0)
    ) {
      throw new Error('INVALID_START_TIME: start_time_ms must be non-negative safe integer');
    }
    if (
      params.end_time_ms !== undefined &&
      (!Number.isSafeInteger(params.end_time_ms) || params.end_time_ms < 0)
    ) {
      throw new Error('INVALID_END_TIME: end_time_ms must be non-negative safe integer');
    }

    // Step 1: Capture session clock skew metadata ONCE before/with intake
    const calibration = await this.calibrateClockSkew();
    const receiptTimeUs = calibration.local_receipt_time_ms * 1_000;

    // Step 2: Fetch public klines
    const queryParts = [`symbol=${cleanSym}`, `interval=${params.interval}`, `limit=${limit}`];
    if (params.start_time_ms !== undefined) {
      queryParts.push(`startTime=${params.start_time_ms}`);
    }
    if (params.end_time_ms !== undefined) {
      queryParts.push(`endTime=${params.end_time_ms}`);
    }
    const rawKlines = await this.getPublicJson(`/api/v3/klines?${queryParts.join('&')}`);
    if (!Array.isArray(rawKlines)) {
      throw new Error('INVALID_KLINES_RESPONSE: expected JSON array');
    }

    const instrument = params.instrument ?? formatCanonicalInstrument(cleanSym);
    const { candles, dropped_unclosed } = parseBinanceKlinesResponse({
      raw_klines: rawKlines,
      symbol: cleanSym,
      instrument,
      interval: params.interval,
      server_time_ms: calibration.server_time_ms,
      receipt_time_us: receiptTimeUs,
      provider_name: this.provider_name,
    });

    const datasetIdentitySha256 = sha256Hex(
      canonicalSerialize({
        provider: this.provider_name,
        symbol: cleanSym,
        interval: params.interval,
        candles: candles.map((c) => [c.start_time, c.open, c.high, c.low, c.close, c.volume]),
      }),
    );

    const metadata: PublicIntakeSessionMetadata = {
      provider: this.provider_name,
      symbol: cleanSym,
      instrument,
      interval: params.interval,
      validation_purpose: 'EMPIRICAL_OPERATIONAL_STRESS_CHECK',
      survivorship_bias_notice: SURVIVORSHIP_NOTICE,
      clock_calibration: calibration,
      closed_candle_count: candles.length,
      dropped_unclosed_candles: dropped_unclosed,
      dataset_identity_sha256: datasetIdentitySha256,
    };

    return deepFreeze({ metadata, candles });
  }

  /**
   * Samples live public `<symbol>@bookTicker` WebSocket frames for `duration_ms` to measure
   * empirical bid/ask spread (bps) for realistic paper-execution friction calibration.
   */
  public async sampleRealtimeBookTicker(params: {
    readonly symbol: string;
    readonly duration_ms: number;
    readonly max_samples?: number;
  }): Promise<Readonly<BookTickerSpreadSummary>> {
    const upperSym = params.symbol.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,20}$/.test(upperSym)) {
      throw new Error(`INVALID_SYMBOL: "${String(params.symbol)}"`);
    }
    if (!Number.isSafeInteger(params.duration_ms) || params.duration_ms <= 0) {
      throw new Error(
        `INVALID_DURATION_MS: duration_ms must be positive safe integer (${String(params.duration_ms)})`,
      );
    }
    const maxSamples = params.max_samples ?? 100;
    if (!Number.isSafeInteger(maxSamples) || maxSamples <= 0) {
      throw new Error(
        `INVALID_MAX_SAMPLES: max_samples must be positive safe integer (${String(maxSamples)})`,
      );
    }
    const cleanSym = upperSym.toLowerCase();
    const WsCtor = globalThis.WebSocket;
    if (typeof WsCtor !== 'function') {
      throw new Error('WEBSOCKET_UNAVAILABLE: globalThis.WebSocket is not available in this runtime');
    }

    const samples: Readonly<NormalizedBookTicker>[] = [];
    const wsUrl = `${this.wsBaseUrl}/${cleanSym}@bookTicker`;

    await new Promise<void>((resolveDone) => {
      let settled = false;
      const ws = new WsCtor(wsUrl);
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          ws.close();
        } catch {
          // ignore close errors
        }
        resolveDone();
      };

      const timer = setTimeout(finish, params.duration_ms);

      ws.onmessage = (ev: MessageEvent) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as unknown;
          const ticker = parseBinanceWsBookTicker(parsed, this.clockMsFn() * 1_000);
          samples.push(ticker);
          if (samples.length >= maxSamples) {
            finish();
          }
        } catch {
          // ignore malformed tick frames cleanly
        }
      };

      ws.onerror = () => finish();
      ws.onclose = () => finish();
    });

    return summarizeBookTickerSpreads(cleanSym.toUpperCase(), samples);
  }

  /**
   * Opens a read-only public `<symbol>@kline_<interval>` WebSocket stream invoking `onClosedCandle`
   * ONLY when `k.x === true` (candle officially finalized by exchange).
   */
  public streamClosedKlines(params: {
    readonly symbol: string;
    readonly interval: SupportedPublicInterval;
    readonly on_closed_candle: (candle: Readonly<CanonicalCandleEvent>) => void;
    readonly on_error?: (err: Error) => void;
  }): PublicStreamHandle {
    const upperSym = params.symbol.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,20}$/.test(upperSym)) {
      throw new Error(`INVALID_SYMBOL: "${String(params.symbol)}"`);
    }
    if (!Object.prototype.hasOwnProperty.call(INTERVAL_US_MAP, params.interval)) {
      throw new Error(`UNSUPPORTED_INTERVAL: "${String(params.interval)}"`);
    }
    const cleanSym = upperSym.toLowerCase();
    const WsCtor = globalThis.WebSocket;
    if (typeof WsCtor !== 'function') {
      throw new Error('WEBSOCKET_UNAVAILABLE: globalThis.WebSocket is not available in this runtime');
    }

    const ws = new WsCtor(`${this.wsBaseUrl}/${cleanSym}@kline_${params.interval}`);
    ws.onmessage = (ev: MessageEvent) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as unknown;
        const closedCandle = parseBinanceWsKline(parsed, this.clockMsFn() * 1_000, this.provider_name);
        if (closedCandle !== null) {
          params.on_closed_candle(closedCandle);
        }
      } catch (err) {
        if (params.on_error) {
          params.on_error(err instanceof Error ? err : new Error(String(err)));
        }
      }
    };
    ws.onerror = () => {
      if (params.on_error) params.on_error(new Error('BINANCE_PUBLIC_WS_ERROR'));
    };

    return {
      close: () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      },
    };
  }
}
