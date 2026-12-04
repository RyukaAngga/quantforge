import {
  CanonicalTradeEvent,
  CanonicalCandleEvent,
} from '@quantforge/event-schema';
import {
  FormingCandle,
  CandleFinalizeResult,
} from '../types.js';
import { ScaleAwareDecimalMath } from '../math/ScaleAwareDecimal.js';
import { BucketCalculator } from './BucketCalculator.js';

export interface TradeAggregatorOptions {
  watermarkUs?: number; // Default 5 seconds (5,000,000 us)
}

export interface IngestTradeResult {
  accepted: boolean;
  reason?: 'ACCEPTED' | 'LATE_WATERMARK' | 'ALREADY_FINALIZED';
  finalizedCandles: CandleFinalizeResult[];
}

function sanitizeIdPart(str: string): string {
  return str.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * Compares two trades occurring at the exact same event_time.
 * Returns -1 if a should be ordered before b, 1 if a should be ordered after b, 0 if canonically equivalent.
 */
function tieBreakTrades(a: CanonicalTradeEvent, b: CanonicalTradeEvent): number {
  if (a.trade_id && b.trade_id && a.trade_id !== b.trade_id) {
    return a.trade_id.localeCompare(b.trade_id);
  }
  // Secondary canonical tuple tie-break: price:quantity:side
  const tupleA = `${a.price}:${a.quantity}:${a.side}`;
  const tupleB = `${b.price}:${b.quantity}:${b.side}`;
  return tupleA.localeCompare(tupleB);
}

export class TradeAggregator {
  public readonly interval: string;
  public readonly intervalUs: number;
  public readonly watermarkUs: number;

  private maxEventTimeSeenUs: number = 0;
  private lastFinalizedStartTimeUs: number = -1;
  private openBuckets: Map<number, FormingCandle> = new Map();

  constructor(interval: string, options?: TradeAggregatorOptions) {
    this.interval = interval;
    this.intervalUs = BucketCalculator.parseIntervalToUs(interval);
    this.watermarkUs = options?.watermarkUs ?? 5_000_000; // 5 seconds
  }

  get watermarkTimeUs(): number {
    return Math.max(0, this.maxEventTimeSeenUs - this.watermarkUs);
  }

  getLastFinalizedStartTimeUs(): number {
    return this.lastFinalizedStartTimeUs;
  }

  getFormingCandle(bucketStartUs?: number): FormingCandle | null {
    if (bucketStartUs !== undefined) {
      return this.openBuckets.get(bucketStartUs) ?? null;
    }
    // Return latest open bucket if any
    let latestStart = -1;
    let latestCandle: FormingCandle | null = null;
    for (const [start, candle] of this.openBuckets.entries()) {
      if (start > latestStart) {
        latestStart = start;
        latestCandle = candle;
      }
    }
    return latestCandle;
  }

  getOpenBuckets(): Map<number, FormingCandle> {
    return this.openBuckets;
  }

  ingestTrade(trade: CanonicalTradeEvent): IngestTradeResult {
    const eventTime = trade.timestamps.event_time;

    // Advance max event time seen
    if (eventTime > this.maxEventTimeSeenUs) {
      this.maxEventTimeSeenUs = eventTime;
    }

    const currentWatermark = this.watermarkTimeUs;

    // Check 1: Late event past watermark
    if (eventTime < currentWatermark) {
      return {
        accepted: false,
        reason: 'LATE_WATERMARK',
        finalizedCandles: this.checkFinalization(),
      };
    }

    const bucketStart = BucketCalculator.getBucketStart(eventTime, this.intervalUs);

    // Check 2: Bucket has already been finalized
    if (bucketStart <= this.lastFinalizedStartTimeUs) {
      return {
        accepted: false,
        reason: 'ALREADY_FINALIZED',
        finalizedCandles: this.checkFinalization(),
      };
    }

    // Process trade into open bucket
    const priceDec = ScaleAwareDecimalMath.parse(trade.price);
    const qtyDec = ScaleAwareDecimalMath.parse(trade.quantity);

    let quoteDec = trade.quote_quantity
      ? ScaleAwareDecimalMath.parse(trade.quote_quantity)
      : ScaleAwareDecimalMath.multiply(priceDec, qtyDec);

    let bucket = this.openBuckets.get(bucketStart);

    if (!bucket) {
      const bucketEnd = BucketCalculator.getBucketEnd(bucketStart, this.intervalUs);
      bucket = {
        start_time: bucketStart,
        end_time: bucketEnd,
        open: trade.price,
        high: trade.price,
        low: trade.price,
        close: trade.price,
        volume: qtyDec,
        quote_volume: quoteDec,
        trade_count: 1,
        first_event_time: eventTime,
        last_event_time: eventTime,
        first_trade_id: trade.trade_id,
        last_trade_id: trade.trade_id,
        max_receive_time: trade.timestamps.receive_time,
      };
      this.openBuckets.set(bucketStart, bucket);
    } else {
      // Reconcile open price if earlier
      if (
        eventTime < bucket.first_event_time ||
        (eventTime === bucket.first_event_time &&
          tieBreakTrades(trade, {
            ...trade,
            trade_id: bucket.first_trade_id,
            price: bucket.open,
          }) < 0)
      ) {
        bucket.open = trade.price;
        bucket.first_event_time = eventTime;
        bucket.first_trade_id = trade.trade_id;
      }

      // Reconcile close price if later
      if (
        eventTime > bucket.last_event_time ||
        (eventTime === bucket.last_event_time &&
          tieBreakTrades(trade, {
            ...trade,
            trade_id: bucket.last_trade_id,
            price: bucket.close,
          }) > 0)
      ) {
        bucket.close = trade.price;
        bucket.last_event_time = eventTime;
        bucket.last_trade_id = trade.trade_id;
      }

      // High / Low bounds
      const currentHighDec = ScaleAwareDecimalMath.parse(bucket.high);
      if (ScaleAwareDecimalMath.compare(priceDec, currentHighDec) > 0) {
        bucket.high = trade.price;
      }

      const currentLowDec = ScaleAwareDecimalMath.parse(bucket.low);
      if (ScaleAwareDecimalMath.compare(priceDec, currentLowDec) < 0) {
        bucket.low = trade.price;
      }

      // Exact volume accumulation
      bucket.volume = ScaleAwareDecimalMath.add(bucket.volume, qtyDec);
      bucket.quote_volume = ScaleAwareDecimalMath.add(bucket.quote_volume, quoteDec);
      bucket.trade_count += 1;
      bucket.max_receive_time = Math.max(bucket.max_receive_time, trade.timestamps.receive_time);
    }

    const finalizedCandles = this.checkFinalization(trade.provider, trade.instrument, trade.is_synthetic);

    return {
      accepted: true,
      reason: 'ACCEPTED',
      finalizedCandles,
    };
  }

  /**
   * Finalizes any open buckets whose end_time <= current watermark.
   */
  private checkFinalization(
    provider: string = 'unknown',
    instrument: string = 'unknown',
    isSynthetic: boolean = false
  ): CandleFinalizeResult[] {
    const watermark = this.watermarkTimeUs;
    const finalized: CandleFinalizeResult[] = [];

    // Sort bucket starts ascending for deterministic chronological emission
    const sortedStarts = Array.from(this.openBuckets.keys()).sort((a, b) => a - b);

    for (const bucketStart of sortedStarts) {
      const bucket = this.openBuckets.get(bucketStart);
      if (!bucket) continue;

      if (bucket.end_time <= watermark) {
        const cleanProvider = sanitizeIdPart(provider);
        const cleanInstrument = sanitizeIdPart(instrument);
        const eventId = `agg_cndl_${cleanProvider}_${cleanInstrument}_${this.interval}_${bucket.start_time}`;

        // Timestamp vector contract for aggregated candles:
        //
        //   event_time  = bucket.end_time                         (canonical market chronology)
        //   receive_time = max(max_receive_time_i, bucket.end_time)
        //                  The normalization is REQUIRED to satisfy the Phase 1 schema invariant
        //                  event_time <= receive_time, because bucket.end_time (= event_time) can
        //                  exceed max_receive_time when constituent trades were received before the
        //                  bucket closed (e.g., last trade at t=10s, bucket.end_time=60s).
        //   process_time = receive_time + 1µs                     (deterministic, wall-clock-free)
        //
        // This contract is documented in docs/PROJECT_PLAN.md and docs/ENGINEERING_SPEC.md.
        const receiveTime = Math.max(bucket.max_receive_time, bucket.end_time);
        const processTime = receiveTime + 1;

        const candle: CanonicalCandleEvent = {
          event_id: eventId,
          provider,
          instrument,
          event_type: 'CANDLE',
          timestamps: {
            event_time: bucket.end_time,
            receive_time: receiveTime,
            process_time: processTime,
          },
          is_synthetic: isSynthetic,
          interval: this.interval,
          start_time: bucket.start_time,
          end_time: bucket.end_time,
          open: bucket.open,
          high: bucket.high,
          low: bucket.low,
          close: bucket.close,
          volume: ScaleAwareDecimalMath.format(bucket.volume),
          quote_volume: ScaleAwareDecimalMath.format(bucket.quote_volume),
          trade_count: bucket.trade_count,
          is_closed: true,
        };

        this.lastFinalizedStartTimeUs = Math.max(this.lastFinalizedStartTimeUs, bucket.start_time);
        this.openBuckets.delete(bucketStart);

        finalized.push({
          interval: this.interval,
          finalizedCandle: candle,
        });
      }
    }

    return finalized;
  }

  restoreState(
    maxEventTimeSeenUs: number,
    lastFinalizedStartTimeUs: number,
    openBuckets: Map<number, FormingCandle>
  ): void {
    this.maxEventTimeSeenUs = maxEventTimeSeenUs;
    this.lastFinalizedStartTimeUs = lastFinalizedStartTimeUs;
    this.openBuckets.clear();
    for (const [start, candle] of openBuckets.entries()) {
      this.openBuckets.set(start, { ...candle });
    }
  }

  reset(): void {
    this.maxEventTimeSeenUs = 0;
    this.lastFinalizedStartTimeUs = -1;
    this.openBuckets.clear();
  }
}
