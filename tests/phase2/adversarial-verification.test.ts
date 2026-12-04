/**
 * QuantForge Phase 2 — Adversarial Property Verification Test Suite
 *
 * Covers:
 *  1. True LRU Deduplication Eviction (Accessing A refreshes recency, B is evicted first)
 *  2. Arrival-Order Permutation Independence (Within watermark window: snapshots match 100%)
 *  3. Post-Watermark Data Stream Guard (Trades with lag > W_watermark are deterministically rejected)
 *  4. Timestamp Vector Invariants (event_time <= receive_time <= process_time)
 *  5. 10,000 Mixed-Scale Trade Accumulation (Zero floating-point drift)
 *  6. Extreme Decimal Scale / Micro-price arithmetic
 *  7. Exact Microsecond Watermark & Bucket Boundaries
 *  8. Multi-bucket Simultaneous Open & Finalization
 */

import { describe, test, expect, beforeEach } from 'vitest';
import { MarketState } from '../../services/market-state/src/state/MarketState.js';
import { ScaleAwareDecimalMath } from '../../services/market-state/src/math/ScaleAwareDecimal.js';
import { CanonicalTradeEvent } from '@quantforge/event-schema';

let seq = 0;

function makeTrade(
  eventTimeUs: number,
  price: string,
  quantity: string,
  quoteQty?: string,
  tradeId?: string,
  eventId?: string
): CanonicalTradeEvent {
  seq++;
  const tid = tradeId ?? `adv_tid_${seq}`;
  const eid = eventId ?? `adv_evt_${seq}_${eventTimeUs}`;
  return {
    event_id: eid,
    provider: 'binance',
    instrument: 'BTC/USDT',
    event_type: 'TRADE',
    timestamps: {
      event_time: eventTimeUs,
      receive_time: eventTimeUs + 100,
      process_time: eventTimeUs + 200,
    },
    is_synthetic: false,
    trade_id: tid,
    price,
    quantity,
    quote_quantity: quoteQty,
    side: 'BUY',
    is_buyer_maker: false,
  };
}

describe('Adversarial Verification Suite', () => {
  beforeEach(() => { seq = 0; });

  // ──────────────────────────────────────────────────────────────────────────
  test('1. True LRU Deduplication Eviction: accessing A refreshes its recency over B', () => {
    const ms = new MarketState('binance', 'BTC/USDT', {
      lruCapacity: 3, // Bounded LRU capacity = 3
      mode: 'TRADE_AGGREGATION_MODE',
    });

    const tA = makeTrade(1_000_000, '30000.00', '1.0', undefined, 'tA', 'evt_A');
    const tB = makeTrade(1_000_000, '30000.00', '1.0', undefined, 'tB', 'evt_B');
    const tC = makeTrade(1_000_000, '30000.00', '1.0', undefined, 'tC', 'evt_C');
    const tD = makeTrade(1_000_000, '30000.00', '1.0', undefined, 'tD', 'evt_D');

    // Step 1: Ingest A then B
    ms.applyTrade(tA); // LRU: [evt_A]
    ms.applyTrade(tB); // LRU: [evt_A, evt_B]

    // Step 2: Access A again (duplicate hit) -> refreshes recency in LRU
    ms.applyTrade(tA); // LRU: [evt_B, evt_A] (A moved to most recently used!)
    expect(ms.metrics.duplicate_events_ignored).toBe(1);

    // Step 3: Ingest C -> LRU capacity reached: [evt_B, evt_A, evt_C]
    ms.applyTrade(tC);

    // Step 4: Ingest D -> Evicts least recently used, which is B (not A!)
    ms.applyTrade(tD); // LRU: [evt_A, evt_C, evt_D]

    // Step 5: Re-ingest A before B: A was preserved by LRU recency refresh, so A is STILL in LRU!
    ms.applyTrade(tA);
    expect(ms.metrics.duplicate_events_ignored).toBe(2); // duplicate counter incremented!

    // Step 6: Re-ingest B: since B was evicted at Step 4, B is accepted as a new trade
    ms.applyTrade(tB);
    expect(ms.metrics.duplicate_events_ignored).toBe(2); // duplicate counter unchanged (accepted as new)
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('2. Arrival-Order Permutation Independence: within watermark window, randomized arrival produces 100% identical final market state', () => {
    const base = 1_000_000_000_000;

    // Generate 30 trades spanning 0s to 29s (max lag = 29s).
    // Using a 50s watermark window ensures all trades remain inside the watermark window regardless of arrival permutation.
    const canonicalTrades: CanonicalTradeEvent[] = [];
    for (let i = 0; i < 30; i++) {
      const eventTime = base + i * 1_000_000; // 1s spacing
      canonicalTrades.push(
        makeTrade(eventTime, `${10000 + i * 10}.00`, `${1.0 + (i % 5) * 0.1}`, undefined, `tid_${i}`, `eid_${i}`)
      );
    }

    // Reference run (in-order)
    seq = 100;
    const refMs = new MarketState('binance', 'BTC/USDT', {
      mode: 'TRADE_AGGREGATION_MODE',
      intervals: ['1m'],
      watermarkUs: 50_000_000, // 50s watermark window
    });
    for (const t of canonicalTrades) {
      refMs.applyTrade(t);
    }
    // Finalize by advancing watermark past 60s
    const triggerTrade = makeTrade(base + 115_000_000, '15000.00', '1.0', undefined, 'trigger', 'eid_trigger');
    refMs.applyTrade(triggerTrade);

    const refSnapshot = refMs.getSnapshot();

    // 5 randomized arrival permutations
    for (let perm = 0; perm < 5; perm++) {
      const shuffled = [...canonicalTrades].sort(() => (perm % 2 === 0 ? 0.3 - Math.random() : Math.random() - 0.5));
      const testMs = new MarketState('binance', 'BTC/USDT', {
        mode: 'TRADE_AGGREGATION_MODE',
        intervals: ['1m'],
        watermarkUs: 50_000_000,
      });

      for (const t of shuffled) {
        testMs.applyTrade(t);
      }
      testMs.applyTrade(triggerTrade);

      const testSnapshot = testMs.getSnapshot();

      // Market state snapshot must match reference 100%
      expect(testSnapshot.total_trades).toBe(refSnapshot.total_trades);
      expect(testSnapshot.total_volume).toEqual(refSnapshot.total_volume);
      expect(testSnapshot.total_quote_volume).toEqual(refSnapshot.total_quote_volume);
      expect(testSnapshot.timestamp_us).toBe(refSnapshot.timestamp_us);
      expect(testSnapshot.watermark_time_us).toBe(refSnapshot.watermark_time_us);

      const refCandles = refSnapshot.timeframes['1m'].closed_candles;
      const testCandles = testSnapshot.timeframes['1m'].closed_candles;

      expect(testCandles.length).toBe(refCandles.length);
      for (let c = 0; c < refCandles.length; c++) {
        expect(testCandles[c].open).toBe(refCandles[c].open);
        expect(testCandles[c].high).toBe(refCandles[c].high);
        expect(testCandles[c].low).toBe(refCandles[c].low);
        expect(testCandles[c].close).toBe(refCandles[c].close);
        expect(testCandles[c].volume).toBe(refCandles[c].volume);
        expect(testCandles[c].quote_volume).toBe(refCandles[c].quote_volume);
        expect(testCandles[c].trade_count).toBe(refCandles[c].trade_count);
      }
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('3. Post-Watermark Data Stream Guard: events lagging past watermark window are deterministically rejected', () => {
    const ms = new MarketState('binance', 'BTC/USDT', {
      mode: 'TRADE_AGGREGATION_MODE',
      intervals: ['1m'],
      watermarkUs: 5_000_000, // 5s watermark window
    });

    // Ingest event at t=30s -> watermark becomes 25s
    ms.applyTrade(makeTrade(30_000_000, '50000.00', '1.0'));

    // Attempt to ingest event at t=10s (lag = 20s > 5s watermark window)
    const lateRes = ms.applyTrade(makeTrade(10_000_000, '49000.00', '1.0', undefined, 'late_1', 'eid_late_1'));

    expect(lateRes.length).toBe(0);
    expect(ms.metrics.late_trades_rejected).toBe(1);
    expect(ms.totalTrades).toBe(1); // late trade rejected, totalTrades unchanged
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('4. Timestamp Vector Invariants: event_time <= receive_time <= process_time on generated candles', () => {
    const ms = new MarketState('binance', 'BTC/USDT', {
      mode: 'TRADE_AGGREGATION_MODE',
      intervals: ['1m'],
      watermarkUs: 5_000_000,
    });

    // Trades with receive_time < bucket.end_time
    const t1 = makeTrade(10_000_000, '100.00', '1.0'); // recv = 10_000_500
    const trigger = makeTrade(65_000_000, '100.00', '1.0'); // finalizes bucket [0, 60s)

    ms.applyTrade(t1);
    const finalized = ms.applyTrade(trigger);

    expect(finalized.length).toBe(1);
    const candle = finalized[0].finalizedCandle;

    const { event_time, receive_time, process_time } = candle.timestamps;

    expect(event_time).toBe(60_000_000);
    expect(receive_time).toBeGreaterThanOrEqual(event_time);
    expect(process_time).toBeGreaterThanOrEqual(receive_time);
    expect(process_time).toBe(receive_time + 1);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('5. 10,000 Mixed-Scale Trades Accumulation: zero floating point drift', () => {
    const ms = new MarketState('binance', 'BTC/USDT', {
      mode: 'TRADE_AGGREGATION_MODE',
      intervals: ['1h'],
      watermarkUs: 5_000_000,
    });

    // Ingest 10,000 trades with varying decimal precision (scale 1 to 8)
    const scales = ['0.1', '0.01', '0.001', '0.0001', '0.00001', '0.000001', '0.0000001', '0.00000001'];
    let expectedVol = ScaleAwareDecimalMath.zero(0);

    for (let i = 0; i < 10_000; i++) {
      const qtyStr = scales[i % scales.length];
      const priceStr = '50000.00';
      const qtyDec = ScaleAwareDecimalMath.parse(qtyStr);
      expectedVol = ScaleAwareDecimalMath.add(expectedVol, qtyDec);

      ms.applyTrade(makeTrade(i * 1_000, priceStr, qtyStr));
    }

    const snap = ms.getSnapshot();
    const actualVol = ScaleAwareDecimalMath.deserialize(snap.total_volume);

    expect(ScaleAwareDecimalMath.format(actualVol)).toBe(ScaleAwareDecimalMath.format(expectedVol));
    expect(ms.totalTrades).toBe(10_000);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('6. Extreme Decimal Scale & Micro-price arithmetic verification', () => {
    // 0.00000001234567 * 1000000.00 = 0.0123456700000000
    const micro = ScaleAwareDecimalMath.parse('0.00000001234567');
    const qty = ScaleAwareDecimalMath.parse('1000000.00');
    const quote = ScaleAwareDecimalMath.multiply(micro, qty);

    expect(quote.scale).toBe(16);
    expect(quote.coefficient).toBe(123456700000000n);
    expect(ScaleAwareDecimalMath.format(quote)).toBe('0.0123456700000000');

    // 1.50 + 0.000055 = 1.500055
    const a = ScaleAwareDecimalMath.parse('1.50');
    const b = ScaleAwareDecimalMath.parse('0.000055');
    const sum = ScaleAwareDecimalMath.add(a, b);

    expect(sum.scale).toBe(6);
    expect(ScaleAwareDecimalMath.format(sum)).toBe('1.500055');
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('7. Microsecond Boundary Invariants: bucket bounds floor-division', () => {
    const ONE_MIN = 60_000_000; // 1 minute = 60,000,000 µs

    const ms = new MarketState('binance', 'BTC/USDT', {
      mode: 'TRADE_AGGREGATION_MODE',
      intervals: ['1m'],
      watermarkUs: 5_000_000,
    });

    // Trade at exactly start_time (0 µs)
    ms.applyTrade(makeTrade(0, '100.00', '1.0'));
    // Trade at end_time - 1 µs (59,999,999 µs) -> in bucket [0, 60s)
    ms.applyTrade(makeTrade(ONE_MIN - 1, '105.00', '1.0'));

    const formingBefore = ms.getFormingCandle('1m');
    expect(formingBefore?.trade_count).toBe(2);
    expect(formingBefore?.open).toBe('100.00');
    expect(formingBefore?.close).toBe('105.00');

    // Trade at exact bucket end (60,000,000 µs) -> goes into bucket [60s, 120s)
    ms.applyTrade(makeTrade(ONE_MIN, '110.00', '1.0'));

    // Watermark at 65s triggers finalization of bucket [0, 60s)
    const finRes = ms.applyTrade(makeTrade(65_000_000, '112.00', '1.0'));

    expect(finRes.length).toBe(1);
    const c = finRes[0].finalizedCandle;
    expect(c.start_time).toBe(0);
    expect(c.end_time).toBe(ONE_MIN);
    expect(c.trade_count).toBe(2); // 0 and 59,999,999 (NOT 60,000,000)
    expect(c.close).toBe('105.00');
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('8. Multi-bucket Simultaneous Open & Finalization', () => {
    const ms = new MarketState('binance', 'BTC/USDT', {
      mode: 'TRADE_AGGREGATION_MODE',
      intervals: ['1m'],
      watermarkUs: 5_000_000,
    });

    // Trades in minute 0 [0, 60s)
    ms.applyTrade(makeTrade(10_000_000, '100.00', '1.0'));
    // Trades in minute 1 [60s, 120s)
    ms.applyTrade(makeTrade(70_000_000, '200.00', '1.0'));
    // Trades in minute 2 [120s, 180s)
    ms.applyTrade(makeTrade(130_000_000, '300.00', '1.0'));

    // Watermark is max(130s) - 5s = 125s.
    // This finalizes minute 0 (end=60s <= 125s) AND minute 1 (end=120s <= 125s)!
    // Both buckets finalized simultaneously in ascending chronological order!

    const snap = ms.getSnapshot();
    const closed = snap.timeframes['1m'].closed_candles;

    expect(closed.length).toBe(2);
    expect(closed[0].start_time).toBe(0);
    expect(closed[0].close).toBe('100.00');
    expect(closed[1].start_time).toBe(60_000_000);
    expect(closed[1].close).toBe('200.00');

    // Minute 2 is still open
    const forming = ms.getFormingCandle('1m');
    expect(forming?.start_time).toBe(120_000_000);
    expect(forming?.close).toBe('300.00');
  });
});
