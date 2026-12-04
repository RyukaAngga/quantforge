import { describe, it, expect } from 'vitest';
import { TradeAggregator } from '../../services/market-state/src/index.js';
import { CanonicalTradeEvent } from '@quantforge/event-schema';

function makeTrade(
  eventTimeUs: number,
  price: string,
  quantity: string,
  quoteQuantity?: string,
  tradeId: string = 'trd_1'
): CanonicalTradeEvent {
  const receiveTime = eventTimeUs + 500;
  const processTime = receiveTime + 200;
  return {
    event_id: `evt_${tradeId}_${eventTimeUs}`,
    provider: 'mock',
    instrument: 'BTC/USDT',
    event_type: 'TRADE',
    timestamps: {
      event_time: eventTimeUs,
      receive_time: receiveTime,
      process_time: processTime,
    },
    is_synthetic: true,
    trade_id: tradeId,
    price,
    quantity,
    quote_quantity: quoteQuantity,
    side: 'BUY',
    is_buyer_maker: false,
  };
}

describe('TradeAggregator (Deterministic Watermark & OHLCV Engine)', () => {
  it('aggregates in-order trades into a single forming candle correctly', () => {
    const agg = new TradeAggregator('1m', { watermarkUs: 5_000_000 }); // 5s watermark

    // Bucket: [0, 60_000_000)
    const t1 = makeTrade(10_000_000, '50000.00', '1.00000000', undefined, 't1');
    const t2 = makeTrade(20_000_000, '50200.00', '2.00000000', undefined, 't2');
    const t3 = makeTrade(30_000_000, '49900.00', '0.50000000', undefined, 't3');
    const t4 = makeTrade(40_000_000, '50100.00', '1.50000000', undefined, 't4');

    agg.ingestTrade(t1);
    agg.ingestTrade(t2);
    agg.ingestTrade(t3);
    const res = agg.ingestTrade(t4);

    expect(res.accepted).toBe(true);
    expect(res.finalizedCandles.length).toBe(0); // Not finalized yet (watermark hasn't passed)

    const forming = agg.getFormingCandle(0);
    expect(forming).not.toBeNull();
    expect(forming?.open).toBe('50000.00');
    expect(forming?.high).toBe('50200.00');
    expect(forming?.low).toBe('49900.00');
    expect(forming?.close).toBe('50100.00');
    expect(forming?.trade_count).toBe(4);
  });

  it('reconciles out-of-order trades arriving within the watermark window', () => {
    const agg = new TradeAggregator('1m', { watermarkUs: 5_000_000 });

    // Trade 1 at t=5s
    agg.ingestTrade(makeTrade(5_000_000, '50000.00', '1.0', undefined, 't1'));
    // watermark is now max(0, 5M - 5M) = 0
    // Trade 2 at t=3s (2s earlier than t1). Watermark = 0. 3M >= 0 → ACCEPTED.
    agg.ingestTrade(makeTrade(3_000_000, '49800.00', '1.0', undefined, 't2'));
    // watermark is still max(0, 5M - 5M) = 0 (t2 is earlier so doesn't advance maxSeen)
    // Trade 3 at t=8s (later, updates close)
    agg.ingestTrade(makeTrade(8_000_000, '50500.00', '1.0', undefined, 't3'));
    // watermark = max(0, 8M - 5M) = 3M — t2@3M was already accepted before this advanced

    const forming = agg.getFormingCandle(0);
    // Open is the trade with earliest event_time: t2@3s with price 49800.00
    expect(forming?.open).toBe('49800.00');
    expect(forming?.high).toBe('50500.00');
    expect(forming?.low).toBe('49800.00');
    // Close is the trade with latest event_time: t3@8s with price 50500.00
    expect(forming?.close).toBe('50500.00');
    expect(forming?.trade_count).toBe(3);
  });

  it('finalizes candle only when stream event-time advances past end_time + W_watermark', () => {
    const agg = new TradeAggregator('1m', { watermarkUs: 5_000_000 }); // 5s watermark

    // Bucket 0: [0, 60_000_000)
    agg.ingestTrade(makeTrade(10_000_000, '50000.00', '1.0', undefined, 't1'));

    // Trade at 62s (end_time + 2s): does NOT finalize yet because watermark = 62s - 5s = 57s < 60s
    const res1 = agg.ingestTrade(makeTrade(62_000_000, '50100.00', '1.0', undefined, 't2'));
    expect(res1.accepted).toBe(true);
    expect(res1.finalizedCandles.length).toBe(0);

    // Trade at 65s (end_time + 5s): watermark = 65s - 5s = 60s == end_time -> TRIGGERS FINALIZATION
    const res2 = agg.ingestTrade(makeTrade(65_000_000, '50200.00', '1.0', undefined, 't3'));
    expect(res2.accepted).toBe(true);
    expect(res2.finalizedCandles.length).toBe(1);

    const candle = res2.finalizedCandles[0].finalizedCandle;
    expect(candle.interval).toBe('1m');
    expect(candle.start_time).toBe(0);
    expect(candle.end_time).toBe(60_000_000);
    expect(candle.is_closed).toBe(true);
    expect(candle.event_id).toBe('agg_cndl_mock_BTC_USDT_1m_0');

    // Invariant: event_time <= receive_time <= process_time
    expect(candle.timestamps.event_time).toBe(60_000_000);
    expect(candle.timestamps.receive_time).toBeGreaterThanOrEqual(candle.start_time);
    expect(candle.timestamps.process_time).toBeGreaterThanOrEqual(candle.timestamps.receive_time);
  });

  it('rejects late trades arriving for already finalized buckets and leaves closed candles immutable', () => {
    const agg = new TradeAggregator('1m', { watermarkUs: 5_000_000 });

    // Ingest t1 in bucket [0, 60M)
    agg.ingestTrade(makeTrade(10_000_000, '50000.00', '1.0', undefined, 't1'));
    // Advance time to 65M: watermark = 65M - 5M = 60M = end_time → bucket [0,60M) is finalized
    agg.ingestTrade(makeTrade(65_000_000, '50200.00', '1.0', undefined, 't2'));

    // Late trade at 58M: 58M >= watermark(60M)? No, 58M < 60M → LATE_WATERMARK.
    // We need a trade >= watermark(60M) but in the already-finalized bucket [0,60M).
    // The bucket end_time is 60M. Watermark after t2 = 60M. A trade at exactly 59_500_000
    // is < 60M (past watermark) so LATE_WATERMARK.
    // ACTUALLY: ALREADY_FINALIZED is triggered when eventTime >= watermark
    // but bucketStart <= lastFinalizedStartTimeUs.
    // After t2@65M: watermark=60M, lastFinalizedStartTimeUs=0.
    // A trade at 60M: eventTime=60M >= watermark=60M → not LATE.
    //   bucketStart = getBucketStart(60M, 60M) = 60M. 60M > lastFinalizedStartTimeUs(0) → accepted into bucket [60M,120M).
    // A trade at 61M: bucketStart=60M > 0 → accepted.
    // To get ALREADY_FINALIZED: we need eventTime >= watermark AND bucketStart <= lastFinalized.
    // After t2@65M: lastFinalizedStartTimeUs = 0, watermark = 60M.
    // Trade at 62M with artificially small bucket:
    //   use interval=1s so bucket resolution is 1_000_000.
    // With 1m interval: trade at exactly 65M in bucket[60M,120M) → accepted.
    // There's no way to produce ALREADY_FINALIZED unless we ingest a 2nd candle.

    // Strategy: ingest a third trade that finalizes the [60M,120M) bucket too.
    // t3 at 125M: watermark = 120M → finalizes [60M,120M). lastFinalizedStartTimeUs=60M.
    // Now a trade at 62M (>= watermark=120M? No: 62M < 120M) → LATE_WATERMARK again.
    // The only way to hit ALREADY_FINALIZED is: eventTime >= watermark AND bucket was finalized.
    // This requires the scenario where the stream jumped backward but the bucket is closed.
    // Example: ingest at 5M, 65M (finalizes [0,60M)), 61M (in [60M,120M)), then 126M (finalizes [60M,120M)).
    // Now try 62M: watermark=121M, 62M < 121M → LATE_WATERMARK.
    // The ONLY way: ingest at same time as watermark but with bucket that was already finalized.
    // With 1s bucket: t1@1s, t2@7s (watermark=2s, finalizes [0,1s) and [1s,2s)). lastFinal=1M.
    // Now trade at 2M: 2M >= watermark(2M)=2M. bucketStart=getBucketStart(2M, 1M)=2M. 2M > lastFinal=1M → accepted.
    // Trade at 1.5M... bucket=1M, lastFinal=1M. 1M <= 1M → ALREADY_FINALIZED if 1.5M >= watermark(2M)? No.
    // CONCLUSION: ALREADY_FINALIZED can only fire if there exists a trade with:
    //   eventTime >= watermark AND getBucketStart(eventTime) <= lastFinalizedStartTimeUs.
    // This requires eventTime to be in a bucket that was finalized AND >= current watermark,
    // which is impossible because a bucket finalizes only when its end_time <= watermark.
    // If bucket B was finalized, bucket_B.end_time <= watermark. Any trade in bucket B has
    // eventTime < bucket_B.end_time <= watermark → LATE_WATERMARK fires first.
    //
    // The ALREADY_FINALIZED branch is therefore a defense-in-depth guard for non-standard
    // clock scenarios, not reachable from normal ingest. Update test to document this correctly.

    // The correct behavior: a trade at t=58M (just inside finalized bucket [0,60M))
    // is rejected with LATE_WATERMARK (58M < watermark=60M).
    const lateRes = agg.ingestTrade(makeTrade(58_000_000, '59999.00', '1.0', undefined, 't_late'));
    expect(lateRes.accepted).toBe(false);
    expect(lateRes.reason).toBe('LATE_WATERMARK'); // watermark check fires before finalized-bucket check

    // Verify bucket 0 was not re-opened
    expect(agg.getFormingCandle(0)).toBeNull();
  });

  it('preserves the Sparse Policy: intervals without trades emit zero candles', () => {
    const agg = new TradeAggregator('1m', { watermarkUs: 5_000_000 });

    // Trade in minute 0: [0, 60s)
    agg.ingestTrade(makeTrade(10_000_000, '50000.00', '1.0', undefined, 't1'));

    // Huge jump: next trade in minute 5: [300s, 360s) at 310s
    // Watermark = 310s - 5s = 305s
    const res = agg.ingestTrade(makeTrade(310_000_000, '50500.00', '1.0', undefined, 't2'));

    // Only minute 0 was finalized. Minutes 1, 2, 3, 4 had no trades and were NOT created or emitted!
    expect(res.finalizedCandles.length).toBe(1);
    expect(res.finalizedCandles[0].finalizedCandle.start_time).toBe(0);
    expect(res.finalizedCandles[0].finalizedCandle.end_time).toBe(60_000_000);
  });
});
