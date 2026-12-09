/**
 * QuantForge Phase 7.5 (Bagian 2) — @quantforge/live-market-adapter
 * Public Read-Only Market-Data Adapter Contracts.
 *
 * SECURITY & SCIENTIFIC BOUNDARY:
 *  - READ-ONLY public market-data endpoints ONLY (inspired by RyukaAngga/binance-connector-js
 *    public market methods). Zero trading, zero credentials, zero account access.
 *  - Live fetched datasets MUST carry explicit ClockSkewCalibration metadata recorded once per
 *    intake session and are tagged `EMPIRICAL_OPERATIONAL_STRESS_CHECK` (survivorship-bias aware;
 *    not a replacement for preregistered walk-forward datasets).
 */

import type { CanonicalCandleEvent } from '@quantforge/event-schema';

export type SupportedPublicInterval = '1m' | '5m' | '15m' | '1h' | '4h' | '1d';

export interface ClockSkewCalibration {
  /** Exchange server UTC time in milliseconds from GET /api/v3/time. */
  readonly server_time_ms: number;
  /** Local machine receipt timestamp in milliseconds captured once at intake boundary. */
  readonly local_receipt_time_ms: number;
  /** NTP-midpoint clock offset: server_time_ms - round(t_before_ms + rtt_ms / 2) (positive => local clock lags exchange). */
  readonly clock_offset_ms: number;
  /** Measured HTTP round-trip latency in milliseconds. */
  readonly round_trip_latency_ms: number;
}

export interface ExchangeSymbolRules {
  readonly symbol: string;
  readonly base_asset: string;
  readonly quote_asset: string;
  readonly status: string;
  readonly tick_size: string;
  readonly step_size: string;
  readonly min_notional: string | null;
}

export interface NormalizedBookTicker {
  readonly symbol: string;
  readonly update_id: number;
  readonly best_bid: number;
  readonly best_bid_qty: number;
  readonly best_ask: number;
  readonly best_ask_qty: number;
  readonly mid_price: number;
  /** ((best_ask - best_bid) / mid_price) * 10_000 */
  readonly spread_bps: number;
  readonly receipt_timestamp_us: number;
}

export interface NormalizedAggTrade {
  readonly symbol: string;
  readonly agg_trade_id: number;
  readonly price: number;
  readonly quantity: number;
  readonly trade_timestamp_us: number;
  readonly receipt_timestamp_us: number;
  /** True if buyer was market maker (seller-initiated aggressive market sell). */
  readonly is_buyer_maker: boolean;
}

export interface BookTickerSpreadSummary {
  readonly symbol: string;
  readonly sample_count: number;
  readonly min_spread_bps: number | null;
  readonly median_spread_bps: number | null;
  readonly p95_spread_bps: number | null;
  readonly max_spread_bps: number | null;
}

export interface PublicIntakeSessionMetadata {
  readonly provider: string;
  readonly symbol: string;
  readonly instrument: string;
  readonly interval: SupportedPublicInterval;
  readonly validation_purpose: 'EMPIRICAL_OPERATIONAL_STRESS_CHECK';
  readonly survivorship_bias_notice: string;
  readonly clock_calibration: ClockSkewCalibration;
  readonly closed_candle_count: number;
  readonly dropped_unclosed_candles: number;
  readonly dataset_identity_sha256: string;
}

export interface HistoricalKlineFetchResult {
  readonly metadata: Readonly<PublicIntakeSessionMetadata>;
  readonly candles: readonly Readonly<CanonicalCandleEvent>[];
}

export interface PublicStreamHandle {
  close(): void;
}

/**
 * Provider-agnostic interface isolating external public market-data connectivity
 * cleanly behind an optional adapter boundary.
 */
export interface PublicMarketDataAdapter {
  readonly provider_name: string;
  calibrateClockSkew(): Promise<Readonly<ClockSkewCalibration>>;
  fetchExchangeSymbolRules(symbol: string): Promise<Readonly<ExchangeSymbolRules>>;
  fetchHistoricalKlines(params: {
    readonly symbol: string;
    readonly instrument?: string;
    readonly interval: SupportedPublicInterval;
    readonly limit?: number;
    readonly start_time_ms?: number;
    readonly end_time_ms?: number;
  }): Promise<Readonly<HistoricalKlineFetchResult>>;
  sampleRealtimeBookTicker(params: {
    readonly symbol: string;
    readonly duration_ms: number;
    readonly max_samples?: number;
  }): Promise<Readonly<BookTickerSpreadSummary>>;
}
