import {
  CanonicalTradeEvent,
  CanonicalCandleEvent,
} from '@quantforge/event-schema';

/**
 * Exact scale-aware decimal representation:
 * value = coefficient * 10^(-scale)
 * coefficient is signed (negative if value is negative).
 */
export interface ScaleAwareDecimal {
  coefficient: bigint;
  scale: number;
}

export interface SerializedDecimal {
  coefficient: string;
  scale: number;
}

export type MarketStateMode = 'TRADE_AGGREGATION_MODE' | 'DIRECT_CANDLE_MODE';

export interface FormingCandle {
  start_time: number;
  end_time: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: ScaleAwareDecimal;
  quote_volume: ScaleAwareDecimal;
  trade_count: number;
  first_event_time: number;
  last_event_time: number;
  first_trade_id: string;
  last_trade_id: string;
  max_receive_time: number;
}

export interface SerializedFormingCandle {
  start_time: number;
  end_time: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: SerializedDecimal;
  quote_volume: SerializedDecimal;
  trade_count: number;
  first_event_time: number;
  last_event_time: number;
  first_trade_id: string;
  last_trade_id: string;
  max_receive_time: number;
}

export interface CandleFinalizeResult {
  interval: string;
  finalizedCandle: CanonicalCandleEvent;
}

export interface MarketStateMetrics {
  duplicate_events_ignored: number;
  out_of_order_reconciled: number;
  late_trades_rejected: number;
}

export interface TimeframeSnapshotData {
  last_finalized_start_time_us: number;
  forming_candle: SerializedFormingCandle | null;
  closed_candles: CanonicalCandleEvent[];
}

export interface MarketStateSnapshot {
  provider: string;
  instrument: string;
  mode: MarketStateMode;
  timestamp_us: number;
  watermark_time_us: number;
  latest_trade: CanonicalTradeEvent | null;
  total_trades: number;
  total_volume: SerializedDecimal;
  total_quote_volume: SerializedDecimal;
  timeframes: Record<string, TimeframeSnapshotData>;
  recent_trades: CanonicalTradeEvent[];
  seen_event_ids: string[];
  metrics: MarketStateMetrics;
}

export interface IMarketState {
  readonly provider: string;
  readonly instrument: string;
  readonly mode: MarketStateMode;
  readonly lastEventTimeUs: number;
  readonly watermarkTimeUs: number;
  readonly latestTrade: CanonicalTradeEvent | null;
  readonly totalTrades: number;
  readonly totalVolume: ScaleAwareDecimal;
  readonly totalQuoteVolume: ScaleAwareDecimal;
  readonly metrics: Readonly<MarketStateMetrics>;

  applyTrade(trade: CanonicalTradeEvent): CandleFinalizeResult[];
  applyCandle(candle: CanonicalCandleEvent): void;
  getClosedCandles(interval: string, count?: number): CanonicalCandleEvent[];
  getFormingCandle(interval: string): FormingCandle | null;
  getRecentTrades(count?: number): CanonicalTradeEvent[];
  getSnapshot(): MarketStateSnapshot;
  restoreSnapshot(snapshot: MarketStateSnapshot): void;
  reset(): void;
}

export interface IMarketStateStore {
  getOrCreateState(
    provider: string,
    instrument: string,
    mode?: MarketStateMode
  ): IMarketState;
  getState(provider: string, instrument: string): IMarketState | undefined;
  ingestTrade(trade: CanonicalTradeEvent): CandleFinalizeResult[];
  ingestCandle(candle: CanonicalCandleEvent): void;
  takeSnapshot(provider: string, instrument: string): MarketStateSnapshot;
  restoreSnapshot(snapshot: MarketStateSnapshot): void;
  resetAll(): void;
}
