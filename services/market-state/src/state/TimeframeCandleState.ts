import { CanonicalCandleEvent, CanonicalTradeEvent } from '@quantforge/event-schema';
import { CircularBuffer } from '../buffer/CircularBuffer.js';
import { TradeAggregator, IngestTradeResult } from '../aggregator/TradeAggregator.js';
import {
  FormingCandle,
  TimeframeSnapshotData,
  SerializedFormingCandle,
} from '../types.js';
import { ScaleAwareDecimalMath } from '../math/ScaleAwareDecimal.js';

export interface TimeframeCandleStateOptions {
  closedCapacity?: number; // Default M = 2,000 (satisfies Phase 3 RD-005 requirement M >= 1440)
  watermarkUs?: number;    // Default 5,000,000 us (5 seconds)
}

export class TimeframeCandleState {
  public readonly interval: string;
  public readonly closedCandles: CircularBuffer<CanonicalCandleEvent>;
  public readonly aggregator: TradeAggregator;

  constructor(interval: string, options?: TimeframeCandleStateOptions) {
    this.interval = interval;
    const capacity = options?.closedCapacity ?? 2_000;
    this.closedCandles = new CircularBuffer<CanonicalCandleEvent>(capacity);
    this.aggregator = new TradeAggregator(interval, {
      watermarkUs: options?.watermarkUs ?? 5_000_000,
    });
  }

  ingestTrade(trade: CanonicalTradeEvent): IngestTradeResult {
    const result = this.aggregator.ingestTrade(trade);

    // Push any finalized candles into closed ring buffer
    for (const fin of result.finalizedCandles) {
      this.closedCandles.push(fin.finalizedCandle);
    }

    return result;
  }

  ingestDirectCandle(candle: CanonicalCandleEvent): void {
    if (candle.interval !== this.interval) {
      throw new Error(
        `TimeframeCandleState: interval mismatch. Expected "${this.interval}", received "${candle.interval}"`
      );
    }

    if (candle.is_closed) {
      // Check for identical duplicate closed candle at the head
      const latest = this.closedCandles.latest();
      if (latest && latest.start_time === candle.start_time && latest.event_id === candle.event_id) {
        return; // Idempotent: already stored
      }
      this.closedCandles.push(candle);
    }
  }

  getClosedCandles(count?: number): CanonicalCandleEvent[] {
    const all = this.closedCandles.toArray();
    if (count === undefined || count >= all.length) {
      return all;
    }
    return all.slice(all.length - count);
  }

  getFormingCandle(): FormingCandle | null {
    return this.aggregator.getFormingCandle();
  }

  getLastFinalizedStartTimeUs(): number {
    return this.aggregator.getLastFinalizedStartTimeUs();
  }

  reset(): void {
    this.closedCandles.clear();
    this.aggregator.reset();
  }

  toSnapshotData(): TimeframeSnapshotData {
    const forming = this.aggregator.getFormingCandle();
    let serializedForming: SerializedFormingCandle | null = null;

    if (forming) {
      serializedForming = {
        start_time: forming.start_time,
        end_time: forming.end_time,
        open: forming.open,
        high: forming.high,
        low: forming.low,
        close: forming.close,
        volume: ScaleAwareDecimalMath.serialize(forming.volume),
        quote_volume: ScaleAwareDecimalMath.serialize(forming.quote_volume),
        trade_count: forming.trade_count,
        first_event_time: forming.first_event_time,
        last_event_time: forming.last_event_time,
        first_trade_id: forming.first_trade_id,
        last_trade_id: forming.last_trade_id,
        max_receive_time: forming.max_receive_time,
      };
    }

    return {
      last_finalized_start_time_us: this.aggregator.getLastFinalizedStartTimeUs(),
      forming_candle: serializedForming,
      closed_candles: this.closedCandles.toArray(),
    };
  }

  restoreSnapshotData(data: TimeframeSnapshotData): void {
    this.closedCandles.clear();
    for (const candle of data.closed_candles) {
      this.closedCandles.push(candle);
    }

    const openBuckets = new Map<number, FormingCandle>();
    if (data.forming_candle) {
      const f = data.forming_candle;
      openBuckets.set(f.start_time, {
        start_time: f.start_time,
        end_time: f.end_time,
        open: f.open,
        high: f.high,
        low: f.low,
        close: f.close,
        volume: ScaleAwareDecimalMath.deserialize(f.volume),
        quote_volume: ScaleAwareDecimalMath.deserialize(f.quote_volume),
        trade_count: f.trade_count,
        first_event_time: f.first_event_time,
        last_event_time: f.last_event_time,
        first_trade_id: f.first_trade_id,
        last_trade_id: f.last_trade_id,
        max_receive_time: f.max_receive_time,
      });
    }

    // Recover aggregator state.
    // maxEventTimeSeenUs must be the maximum of:
    //   (a) the last closed candle's event_time (= bucket.end_time)
    //   (b) the forming candle's last_event_time (latest trade event time in the open bucket)
    //   (c) the forming candle's max_receive_time (used for process_time invariant)
    // Using only (a) would leave the watermark too low after restore if the forming
    // candle contains trades with later timestamps than any closed candle.
    const lastClosedEventTime =
      data.closed_candles.length > 0
        ? data.closed_candles[data.closed_candles.length - 1].timestamps.event_time
        : 0;

    const formingMaxTime = data.forming_candle
      ? Math.max(data.forming_candle.last_event_time, data.forming_candle.max_receive_time)
      : 0;

    const maxEventTimeSeenUs = Math.max(lastClosedEventTime, formingMaxTime);

    this.aggregator.restoreState(maxEventTimeSeenUs, data.last_finalized_start_time_us, openBuckets);
  }
}
