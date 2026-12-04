import {
  CanonicalTradeEvent,
  CanonicalCandleEvent,
} from '@quantforge/event-schema';
import { CircularBuffer } from '../buffer/CircularBuffer.js';
import { ScaleAwareDecimalMath } from '../math/ScaleAwareDecimal.js';
import { TimeframeCandleState } from './TimeframeCandleState.js';
import {
  IMarketState,
  MarketStateMode,
  ScaleAwareDecimal,
  CandleFinalizeResult,
  MarketStateSnapshot,
  MarketStateMetrics,
  FormingCandle,
} from '../types.js';

export interface MarketStateOptions {
  mode?: MarketStateMode;
  intervals?: string[]; // e.g. ['1s', '5s', '1m', '5m', '1h']
  recentTradesCapacity?: number; // Default N = 1,000
  closedCandlesCapacity?: number; // Default M = 2,000 (satisfies Phase 3 RD-005 M >= 1440)
  watermarkUs?: number; // Default 5,000,000 us (5s)
  lruCapacity?: number; // Default 50,000 event IDs
}

export class MarketState implements IMarketState {
  public readonly provider: string;
  public readonly instrument: string;
  public readonly mode: MarketStateMode;

  public lastEventTimeUs: number = 0;
  public latestTrade: CanonicalTradeEvent | null = null;
  public totalTrades: number = 0;
  public totalVolume: ScaleAwareDecimal = ScaleAwareDecimalMath.zero(0);
  public totalQuoteVolume: ScaleAwareDecimal = ScaleAwareDecimalMath.zero(0);

  public readonly metrics: MarketStateMetrics = {
    duplicate_events_ignored: 0,
    out_of_order_reconciled: 0,
    late_trades_rejected: 0,
  };

  private recentTrades: CircularBuffer<CanonicalTradeEvent>;
  private timeframes: Map<string, TimeframeCandleState> = new Map();
  private seenEventIds: Set<string> = new Set();
  private readonly lruCapacity: number;
  private readonly watermarkUs: number;

  constructor(
    provider: string,
    instrument: string,
    options?: MarketStateOptions
  ) {
    this.provider = provider;
    this.instrument = instrument;
    this.mode = options?.mode ?? 'TRADE_AGGREGATION_MODE';
    this.lruCapacity = options?.lruCapacity ?? 50_000;
    this.watermarkUs = options?.watermarkUs ?? 5_000_000;

    const recentCapacity = options?.recentTradesCapacity ?? 1_000;
    this.recentTrades = new CircularBuffer<CanonicalTradeEvent>(recentCapacity);

    const intervals = options?.intervals ?? ['1s', '5s', '1m', '5m', '1h'];
    const closedCap = options?.closedCandlesCapacity ?? 2_000;

    for (const interval of intervals) {
      this.timeframes.set(
        interval,
        new TimeframeCandleState(interval, {
          closedCapacity: closedCap,
          watermarkUs: this.watermarkUs,
        })
      );
    }
  }

  get watermarkTimeUs(): number {
    return Math.max(0, this.lastEventTimeUs - this.watermarkUs);
  }

  private registerEventId(eventId: string): boolean {
    if (this.seenEventIds.has(eventId)) {
      // Refresh recency in Set (delete and re-add puts it at the end of iteration order)
      this.seenEventIds.delete(eventId);
      this.seenEventIds.add(eventId);
      return false; // Duplicate
    }

    if (this.seenEventIds.size >= this.lruCapacity) {
      // Evict least recently used ID (oldest in Set iteration order)
      const oldest = this.seenEventIds.keys().next().value;
      if (oldest !== undefined) {
        this.seenEventIds.delete(oldest);
      }
    }

    this.seenEventIds.add(eventId);
    return true;
  }

  applyTrade(trade: CanonicalTradeEvent): CandleFinalizeResult[] {
    if (this.mode !== 'TRADE_AGGREGATION_MODE') {
      throw new Error(
        `MarketState [${this.provider}:${this.instrument}]: cannot ingest trade in ${this.mode}`
      );
    }

    // 1. Deduplication check
    if (!this.registerEventId(trade.event_id)) {
      this.metrics.duplicate_events_ignored++;
      return []; // Idempotent: zero state mutation
    }

    const eventTime = trade.timestamps.event_time;
    let anyAccepted = false;
    let anyLateRejected = false;
    const allFinalized: CandleFinalizeResult[] = [];

    // 2. Ingest trade across all active timeframes
    for (const tf of this.timeframes.values()) {
      const res = tf.ingestTrade(trade);
      if (res.accepted) {
        anyAccepted = true;
      } else {
        anyLateRejected = true;
      }
      for (const fin of res.finalizedCandles) {
        allFinalized.push(fin);
      }
    }

    // 3. Update telemetry and metrics
    if (anyLateRejected && !anyAccepted) {
      this.metrics.late_trades_rejected++;
    } else if (anyAccepted) {
      if (this.latestTrade && eventTime < this.latestTrade.timestamps.event_time) {
        this.metrics.out_of_order_reconciled++;
      }

      this.totalTrades++;
      const qtyDec = ScaleAwareDecimalMath.parse(trade.quantity);
      this.totalVolume = ScaleAwareDecimalMath.add(this.totalVolume, qtyDec);

      const quoteDec = trade.quote_quantity
        ? ScaleAwareDecimalMath.parse(trade.quote_quantity)
        : ScaleAwareDecimalMath.multiply(
            ScaleAwareDecimalMath.parse(trade.price),
            qtyDec
          );
      this.totalQuoteVolume = ScaleAwareDecimalMath.add(this.totalQuoteVolume, quoteDec);

      this.recentTrades.push(trade);

      if (!this.latestTrade || eventTime >= this.latestTrade.timestamps.event_time) {
        this.latestTrade = trade;
      }

      if (eventTime > this.lastEventTimeUs) {
        this.lastEventTimeUs = eventTime;
      }
    }

    return allFinalized;
  }

  applyCandle(candle: CanonicalCandleEvent): void {
    if (this.mode !== 'DIRECT_CANDLE_MODE') {
      throw new Error(
        `MarketState [${this.provider}:${this.instrument}]: cannot ingest direct candle in ${this.mode}`
      );
    }

    if (!this.registerEventId(candle.event_id)) {
      this.metrics.duplicate_events_ignored++;
      return;
    }

    let tf = this.timeframes.get(candle.interval);
    if (!tf) {
      tf = new TimeframeCandleState(candle.interval, {
        watermarkUs: this.watermarkUs,
      });
      this.timeframes.set(candle.interval, tf);
    }

    tf.ingestDirectCandle(candle);

    if (candle.timestamps.event_time > this.lastEventTimeUs) {
      this.lastEventTimeUs = candle.timestamps.event_time;
    }
  }

  getClosedCandles(interval: string, count?: number): CanonicalCandleEvent[] {
    const tf = this.timeframes.get(interval);
    if (!tf) return [];
    return tf.getClosedCandles(count);
  }

  getFormingCandle(interval: string): FormingCandle | null {
    const tf = this.timeframes.get(interval);
    if (!tf) return null;
    return tf.getFormingCandle();
  }

  getRecentTrades(count?: number): CanonicalTradeEvent[] {
    const all = this.recentTrades.toArray();
    if (count === undefined || count >= all.length) {
      return all;
    }
    return all.slice(all.length - count);
  }

  getSnapshot(): MarketStateSnapshot {
    const timeframesSnapshot: Record<string, any> = {};
    for (const [interval, tf] of this.timeframes.entries()) {
      timeframesSnapshot[interval] = tf.toSnapshotData();
    }

    return {
      provider: this.provider,
      instrument: this.instrument,
      mode: this.mode,
      timestamp_us: this.lastEventTimeUs,
      watermark_time_us: this.watermarkTimeUs,
      latest_trade: this.latestTrade ? { ...this.latestTrade } : null,
      total_trades: this.totalTrades,
      total_volume: ScaleAwareDecimalMath.serialize(this.totalVolume),
      total_quote_volume: ScaleAwareDecimalMath.serialize(this.totalQuoteVolume),
      timeframes: timeframesSnapshot,
      recent_trades: this.recentTrades.toArray(),
      seen_event_ids: Array.from(this.seenEventIds),
      metrics: { ...this.metrics },
    };
  }

  restoreSnapshot(snapshot: MarketStateSnapshot): void {
    if (snapshot.provider !== this.provider || snapshot.instrument !== this.instrument) {
      throw new Error(
        `MarketState: snapshot partition mismatch. Expected ${this.provider}:${this.instrument}, received ${snapshot.provider}:${snapshot.instrument}`
      );
    }

    this.lastEventTimeUs = snapshot.timestamp_us;
    this.latestTrade = snapshot.latest_trade ? { ...snapshot.latest_trade } : null;
    this.totalTrades = snapshot.total_trades;
    this.totalVolume = ScaleAwareDecimalMath.deserialize(snapshot.total_volume);
    this.totalQuoteVolume = ScaleAwareDecimalMath.deserialize(snapshot.total_quote_volume);

    this.recentTrades.clear();
    for (const trade of snapshot.recent_trades) {
      this.recentTrades.push(trade);
    }

    this.seenEventIds.clear();
    for (const id of snapshot.seen_event_ids) {
      this.seenEventIds.add(id);
    }

    this.metrics.duplicate_events_ignored = snapshot.metrics.duplicate_events_ignored;
    this.metrics.out_of_order_reconciled = snapshot.metrics.out_of_order_reconciled;
    this.metrics.late_trades_rejected = snapshot.metrics.late_trades_rejected;

    for (const [interval, tfData] of Object.entries(snapshot.timeframes)) {
      let tf = this.timeframes.get(interval);
      if (!tf) {
        tf = new TimeframeCandleState(interval, {
          watermarkUs: this.watermarkUs,
        });
        this.timeframes.set(interval, tf);
      }
      tf.restoreSnapshotData(tfData);
    }
  }

  reset(): void {
    this.lastEventTimeUs = 0;
    this.latestTrade = null;
    this.totalTrades = 0;
    this.totalVolume = ScaleAwareDecimalMath.zero(0);
    this.totalQuoteVolume = ScaleAwareDecimalMath.zero(0);
    this.recentTrades.clear();
    this.seenEventIds.clear();

    this.metrics.duplicate_events_ignored = 0;
    this.metrics.out_of_order_reconciled = 0;
    this.metrics.late_trades_rejected = 0;

    for (const tf of this.timeframes.values()) {
      tf.reset();
    }
  }
}
