import { CanonicalTradeEvent, CanonicalCandleEvent } from '@quantforge/event-schema';

export interface ProviderHealth {
  connected: boolean;
  last_heartbeat: number; // UTC microseconds
  events_received: number;
  latency_ms: number;
  is_synthetic: boolean;
}

export interface IMarketDataProvider {
  readonly providerName: string;
  readonly isSynthetic: boolean;
  initialize(): Promise<void>;
  shutdown(): Promise<void>;
  getHealth(): ProviderHealth;
}

export interface IHistoricalDataProvider extends IMarketDataProvider {
  /**
   * Loads historical trade events chronologically over [startTime, endTime].
   * Timestamps are UTC microseconds.
   */
  loadTrades(
    instrument: string,
    startTime: number,
    endTime: number
  ): AsyncIterable<CanonicalTradeEvent>;

  /**
   * Loads historical finalized candle events over [startTime, endTime].
   * Timestamps are UTC microseconds.
   */
  loadCandles(
    instrument: string,
    interval: string,
    startTime: number,
    endTime: number
  ): Promise<CanonicalCandleEvent[]>;
}

export interface IRealtimeDataProvider extends IMarketDataProvider {
  subscribeTrades(
    instrument: string,
    handler: (trade: CanonicalTradeEvent) => void
  ): Promise<void>;

  subscribeCandles(
    instrument: string,
    interval: string,
    handler: (candle: CanonicalCandleEvent) => void
  ): Promise<void>;

  unsubscribe(instrument: string): Promise<void>;
}
