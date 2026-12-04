import { describe, it, expect } from 'vitest';
import { TradeAggregator } from '../../services/market-state/src/index.js';
import { CanonicalTradeEvent } from '@quantforge/event-schema';

function makeTrade(
  eventId: string,
  eventTimeUs: number,
  tradeId: string,
  price: string,
  qty: string = '1.0'
): CanonicalTradeEvent {
  return {
    event_id: eventId,
    provider: 'mock',
    instrument: 'BTC/USDT',
    event_type: 'TRADE',
    timestamps: {
      event_time: eventTimeUs,
      receive_time: eventTimeUs + 100,
      process_time: eventTimeUs + 200,
    },
    is_synthetic: true,
    trade_id: tradeId,
    price,
    quantity: qty,
    side: 'BUY',
    is_buyer_maker: false,
  };
}

describe('Event Ordering & Canonical Equivalence', () => {
  it('strictly orders candle open/close by event_time regardless of arrival order', () => {
    const agg = new TradeAggregator('1m', { watermarkUs: 5_000_000 });

    // Trade with t=5s arrives FIRST
    agg.ingestTrade(makeTrade('e2', 5_000_000, 'trd_2', '50200.00'));
    // watermark = max(0, 5M - 5M) = 0

    // Trade with t=3s arrives SECOND (earlier event_time, 2s behind the current max → within watermark=0)
    agg.ingestTrade(makeTrade('e1', 3_000_000, 'trd_1', '49800.00'));

    // Trade with t=8s arrives THIRD (latest event_time, advances watermark to 3M)
    agg.ingestTrade(makeTrade('e3', 8_000_000, 'trd_3', '50500.00'));

    const forming = agg.getFormingCandle(0);
    // Open MUST be 49800.00 (from t=3s, even though it arrived after t=5s)
    expect(forming?.open).toBe('49800.00');
    // Close MUST be 50500.00 (from t=8s)
    expect(forming?.close).toBe('50500.00');
  });

  it('tie-breaks equal event_time deterministically using alphanumeric trade_id', () => {
    const agg = new TradeAggregator('1m', { watermarkUs: 5_000_000 });

    // Two trades with exact same event_time = 10_000_000 us
    const tA = makeTrade('ea', 10_000_000, 'trd_aaa', '50000.00');
    const tB = makeTrade('eb', 10_000_000, 'trd_zzz', '50100.00');

    // Ingest in reverse arrival order: tB then tA
    agg.ingestTrade(tB);
    agg.ingestTrade(tA);

    const forming = agg.getFormingCandle(0);
    // Since 'trd_aaa' < 'trd_zzz', tA is earlier in tie-break and determines open
    expect(forming?.open).toBe('50000.00');
    // 'trd_zzz' is later in tie-break and determines close
    expect(forming?.close).toBe('50100.00');
  });

  it('guarantees commutative aggregation for canonically equivalent events', () => {
    // Two identical canonical trades (same price, qty, side, time)
    const t1 = makeTrade('e1', 10_000_000, 'trd_dup', '50000.00', '1.0');
    const t2 = makeTrade('e2', 10_000_000, 'trd_dup', '50000.00', '1.0');

    const agg1 = new TradeAggregator('1m');
    agg1.ingestTrade(t1);
    agg1.ingestTrade(t2);

    const agg2 = new TradeAggregator('1m');
    agg2.ingestTrade(t2);
    agg2.ingestTrade(t1);

    const candle1 = agg1.getFormingCandle(0);
    const candle2 = agg2.getFormingCandle(0);

    expect(candle1?.volume).toEqual(candle2?.volume);
    expect(candle1?.open).toBe(candle2?.open);
    expect(candle1?.close).toBe(candle2?.close);
  });
});
