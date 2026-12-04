import {
  CanonicalTradeEvent,
  CanonicalCandleEvent,
  PipelineLatencyLog,
} from '@quantforge/event-schema';

export interface StorageStats {
  tradesCount: number;
  candlesCount: number;
  latencyLogsCount: number;
}

export interface IStorageAdapter {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  runMigrations(): Promise<void>;

  persistTrade(trade: CanonicalTradeEvent): Promise<void>;
  persistTradesBatch(trades: CanonicalTradeEvent[]): Promise<void>;

  persistCandle(candle: CanonicalCandleEvent): Promise<void>;
  persistCandlesBatch(candles: CanonicalCandleEvent[]): Promise<void>;

  persistLatencyLog(log: PipelineLatencyLog): Promise<void>;
  persistLatencyLogsBatch(logs: PipelineLatencyLog[]): Promise<void>;

  getCandles(
    instrument: string,
    interval: string,
    startTime: number,
    endTime: number
  ): Promise<CanonicalCandleEvent[]>;

  getTrades(
    instrument: string,
    startTime: number,
    endTime: number
  ): Promise<CanonicalTradeEvent[]>;

  getLatencyLogs(
    startTime: number,
    endTime: number
  ): Promise<PipelineLatencyLog[]>;

  getStats(): Promise<StorageStats>;
}
