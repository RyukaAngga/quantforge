import {
  CanonicalTradeEvent,
  CanonicalCandleEvent,
  PipelineLatencyLog,
} from '@quantforge/event-schema';
import { IStorageAdapter, StorageStats } from '@quantforge/domain';

export class InMemoryStorageAdapter implements IStorageAdapter {
  private isConnected: boolean = false;
  private migrationsRun: boolean = false;

  // Keyed by event_id for primary key uniqueness and idempotency
  private tradesByEventId: Map<string, CanonicalTradeEvent> = new Map();
  // Keyed by event_id
  private candlesByEventId: Map<string, CanonicalCandleEvent> = new Map();
  // Keyed by provider:instrument:interval:start_time for candle bucket constraint
  private candleBuckets: Map<string, string> = new Map();

  private latencyLogs: PipelineLatencyLog[] = [];

  async connect(): Promise<void> {
    this.isConnected = true;
  }

  async disconnect(): Promise<void> {
    this.isConnected = false;
  }

  async runMigrations(): Promise<void> {
    this.migrationsRun = true;
  }

  isReady(): boolean {
    return this.isConnected && this.migrationsRun;
  }

  /**
   * Idempotent trade insertion.
   * If event_id already exists, ignores insert without error.
   */
  async persistTrade(trade: CanonicalTradeEvent): Promise<void> {
    if (!this.tradesByEventId.has(trade.event_id)) {
      this.tradesByEventId.set(trade.event_id, trade);
    }
  }

  async persistTradesBatch(trades: CanonicalTradeEvent[]): Promise<void> {
    for (const trade of trades) {
      await this.persistTrade(trade);
    }
  }

  /**
   * Idempotent candle insertion.
   * Enforces event_id uniqueness and (provider, instrument, interval, start_time) bucket constraint.
   */
  async persistCandle(candle: CanonicalCandleEvent): Promise<void> {
    const bucketKey = `${candle.provider}:${candle.instrument}:${candle.interval}:${candle.start_time}`;

    // If event_id already exists, ignore
    if (this.candlesByEventId.has(candle.event_id)) {
      return;
    }

    // If bucket already occupied by another event_id, update or ignore (idempotent)
    const existingEventId = this.candleBuckets.get(bucketKey);
    if (existingEventId && existingEventId !== candle.event_id) {
      // Overwrite/replace bucket or keep latest finalized candle
      this.candlesByEventId.delete(existingEventId);
    }

    this.candlesByEventId.set(candle.event_id, candle);
    this.candleBuckets.set(bucketKey, candle.event_id);
  }

  async persistCandlesBatch(candles: CanonicalCandleEvent[]): Promise<void> {
    for (const candle of candles) {
      await this.persistCandle(candle);
    }
  }

  async persistLatencyLog(log: PipelineLatencyLog): Promise<void> {
    this.latencyLogs.push(log);
  }

  async persistLatencyLogsBatch(logs: PipelineLatencyLog[]): Promise<void> {
    this.latencyLogs.push(...logs);
  }

  async getCandles(
    instrument: string,
    interval: string,
    startTime: number,
    endTime: number
  ): Promise<CanonicalCandleEvent[]> {
    const results: CanonicalCandleEvent[] = [];
    for (const candle of this.candlesByEventId.values()) {
      if (
        candle.instrument === instrument &&
        candle.interval === interval &&
        candle.start_time >= startTime &&
        candle.start_time <= endTime
      ) {
        results.push(candle);
      }
    }
    return results.sort((a, b) => a.start_time - b.start_time);
  }

  async getTrades(
    instrument: string,
    startTime: number,
    endTime: number
  ): Promise<CanonicalTradeEvent[]> {
    const results: CanonicalTradeEvent[] = [];
    for (const trade of this.tradesByEventId.values()) {
      if (
        trade.instrument === instrument &&
        trade.timestamps.event_time >= startTime &&
        trade.timestamps.event_time <= endTime
      ) {
        results.push(trade);
      }
    }
    return results.sort((a, b) => a.timestamps.event_time - b.timestamps.event_time);
  }

  async getLatencyLogs(
    startTime: number,
    endTime: number
  ): Promise<PipelineLatencyLog[]> {
    return this.latencyLogs
      .filter((l) => l.recorded_at >= startTime && l.recorded_at <= endTime)
      .sort((a, b) => a.recorded_at - b.recorded_at);
  }

  async getStats(): Promise<StorageStats> {
    return {
      tradesCount: this.tradesByEventId.size,
      candlesCount: this.candlesByEventId.size,
      latencyLogsCount: this.latencyLogs.length,
    };
  }

  /** Clears all storage for testing */
  clear(): void {
    this.tradesByEventId.clear();
    this.candlesByEventId.clear();
    this.candleBuckets.clear();
    this.latencyLogs = [];
  }
}
