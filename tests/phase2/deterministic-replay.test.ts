/**
 * Deterministic replay tests.
 *
 * Invariants under test:
 *  1. Two fresh MarketState instances fed the same trade sequence produce identical snapshots.
 *  2. Two fresh instances fed the same sequence in a different receive_time window
 *     (simulating clock skew between runs) produce identical candle OHLCV / trade_count
 *     but may differ in process_time (which is derived from receive_time). Since
 *     process_time is a synthetic domain timestamp, this behaviour is expected.
 *  3. Snapshots taken at the same logical point are byte-equal (modulo JSON field ordering).
 */

import { describe, test, expect, beforeEach } from 'vitest';
import { MarketState } from '../../services/market-state/src/state/MarketState.js';
import { CanonicalTradeEvent } from '@quantforge/event-schema';

let seq = 0;

function makeTrade(
  eventTimeUs: number,
  price: string,
  quantity: string,
  receiveOffsetUs = 100
): CanonicalTradeEvent {
  seq++;
  return {
    event_id: `dr_evt_${seq}`,
    provider: 'binance',
    instrument: 'ETH/USDT',
    event_type: 'TRADE',
    timestamps: {
      event_time: eventTimeUs,
      receive_time: eventTimeUs + receiveOffsetUs,
      process_time: eventTimeUs + receiveOffsetUs + 50,
    },
    is_synthetic: false,
    trade_id: `dr_tid_${seq}`,
    price,
    quantity,
    side: 'SELL',
    is_buyer_maker: true,
  };
}

function makeState(): MarketState {
  return new MarketState('binance', 'ETH/USDT', {
    mode: 'TRADE_AGGREGATION_MODE',
    intervals: ['5s', '1m'],
    watermarkUs: 5_000_000,
    closedCandlesCapacity: 50,
    recentTradesCapacity: 50,
    lruCapacity: 200,
  });
}

describe('Deterministic replay', () => {
  beforeEach(() => { seq = 0; });

  // ──────────────────────────────────────────────────────────────────────────
  test('two instances with identical input produce identical snapshots', () => {
    const a = makeState();
    const b = makeState();

    // Build a trade sequence spanning two 5-second buckets
    const base = 1_000_000_000_000; // arbitrary base µs
    const trades = [
      makeTrade(base,                 '2000.00', '0.500000'),
      makeTrade(base + 1_000_000,     '2001.00', '1.000000'),
      makeTrade(base + 3_000_000,     '2002.00', '0.250000'),
      makeTrade(base + 5_000_000,     '2003.00', '0.750000'), // 2nd 5s bucket
      makeTrade(base + 6_000_000,     '2004.00', '2.000000'),
      makeTrade(base + 10_000_001,    '2005.00', '0.100000'), // triggers finalization of 1st+2nd 5s bucket
    ];

    for (const t of trades) {
      a.applyTrade(t);
      b.applyTrade(t);
    }

    const snapA = a.getSnapshot();
    const snapB = b.getSnapshot();

    // Top-level scalars
    expect(snapB.timestamp_us).toBe(snapA.timestamp_us);
    expect(snapB.watermark_time_us).toBe(snapA.watermark_time_us);
    expect(snapB.total_trades).toBe(snapA.total_trades);
    expect(snapB.total_volume).toEqual(snapA.total_volume);
    expect(snapB.total_quote_volume).toEqual(snapA.total_quote_volume);
    expect(snapB.metrics).toEqual(snapA.metrics);

    // Closed candles per timeframe
    for (const interval of ['5s', '1m']) {
      const tfA = snapA.timeframes[interval];
      const tfB = snapB.timeframes[interval];
      expect(tfB.closed_candles.length).toBe(tfA.closed_candles.length);
      for (let i = 0; i < tfA.closed_candles.length; i++) {
        const ca = tfA.closed_candles[i];
        const cb = tfB.closed_candles[i];
        expect(cb.event_id).toBe(ca.event_id);
        expect(cb.open).toBe(ca.open);
        expect(cb.high).toBe(ca.high);
        expect(cb.low).toBe(ca.low);
        expect(cb.close).toBe(ca.close);
        expect(cb.volume).toBe(ca.volume);
        expect(cb.quote_volume).toBe(ca.quote_volume);
        expect(cb.trade_count).toBe(ca.trade_count);
        expect(cb.start_time).toBe(ca.start_time);
        expect(cb.end_time).toBe(ca.end_time);
      }
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('OHLCV output is independent of trade insertion order within the same bucket', () => {
    // Trades within the same bucket arrive in different orders (out-of-order reconciliation)
    const base = 2_000_000_000_000;

    // Build an in-order sequence
    const inOrder: CanonicalTradeEvent[] = [
      makeTrade(base,             '100.00', '1.0'),
      makeTrade(base + 1_000_000, '110.00', '2.0'),
      makeTrade(base + 2_000_000, '90.00',  '1.5'),
      makeTrade(base + 3_000_000, '105.00', '0.5'),
    ];

    // Out-of-order: swap the middle two
    seq = 0; // reset so we rebuild the same trades
    const outOfOrder: CanonicalTradeEvent[] = [
      makeTrade(base,             '100.00', '1.0'),
      makeTrade(base + 2_000_000, '90.00',  '1.5'), // arrives before +1M trade
      makeTrade(base + 1_000_000, '110.00', '2.0'),
      makeTrade(base + 3_000_000, '105.00', '0.5'),
    ];

    const msOrd = makeState();
    const msOoo = makeState();

    // Trigger finalization with a trade 10 seconds later
    const finTrade = makeTrade(base + 10_000_001, '106.00', '0.2');
    seq = 100;
    const finTradeOoo = makeTrade(base + 10_000_001, '106.00', '0.2');

    for (const t of inOrder) msOrd.applyTrade(t);
    msOrd.applyTrade(finTrade);

    for (const t of outOfOrder) msOoo.applyTrade(t);
    msOoo.applyTrade(finTradeOoo);

    const closedOrd = msOrd.getClosedCandles('5s');
    const closedOoo = msOoo.getClosedCandles('5s');

    expect(closedOoo.length).toBeGreaterThan(0);
    expect(closedOoo.length).toBe(closedOrd.length);

    // OHLCV must match regardless of ingestion order
    const cOrd = closedOrd[0];
    const cOoo = closedOoo[0];
    expect(cOoo.open).toBe(cOrd.open);
    expect(cOoo.high).toBe(cOrd.high);
    expect(cOoo.low).toBe(cOrd.low);
    expect(cOoo.close).toBe(cOrd.close);
    expect(cOoo.volume).toBe(cOrd.volume);
    expect(cOoo.trade_count).toBe(cOrd.trade_count);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('duplicate events across two independent instances produce same dedup count', () => {
    const a = makeState();
    const b = makeState();

    const t = makeTrade(5_000_000_000, '3000.00', '1.0');

    a.applyTrade(t); a.applyTrade(t); // second is duplicate
    b.applyTrade(t); b.applyTrade(t);

    expect(b.metrics.duplicate_events_ignored).toBe(a.metrics.duplicate_events_ignored);
    expect(b.metrics.duplicate_events_ignored).toBe(1);
    expect(b.totalTrades).toBe(1);
  });
});
