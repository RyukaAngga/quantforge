/**
 * Snapshot / restore tests for MarketState.
 *
 * Invariants under test:
 *  1. Round-trip: getSnapshot() → restoreSnapshot() → getSnapshot() produces identical output.
 *  2. Continuation equivalence: after restore, ingesting the same subsequent trades produces
 *     the same closed candles and metrics as a never-interrupted instance.
 *  3. Watermark is correctly restored when only a forming candle exists (no closed candles yet).
 *  4. seen_event_ids are preserved across snapshot/restore, so re-ingesting old events is ignored.
 */

import { describe, test, expect, beforeEach } from 'vitest';
import { MarketState } from '../../services/market-state/src/state/MarketState.js';
import { CanonicalTradeEvent } from '@quantforge/event-schema';

// ── helpers ──────────────────────────────────────────────────────────────────

let tradeSeq = 0;
function makeTrade(
  eventTimeUs: number,
  price: string,
  quantity: string,
  quoteQty?: string
): CanonicalTradeEvent {
  tradeSeq++;
  return {
    event_id: `trade_snap_${tradeSeq}`,
    provider: 'test-provider',
    instrument: 'BTC/USDT',
    event_type: 'TRADE',
    timestamps: {
      event_time: eventTimeUs,
      receive_time: eventTimeUs + 100,
      process_time: eventTimeUs + 200,
    },
    is_synthetic: false,
    trade_id: `tid_snap_${tradeSeq}`,
    price,
    quantity,
    quote_quantity: quoteQty,
    side: 'BUY',
    is_buyer_maker: false,
  };
}

function makeState(): MarketState {
  return new MarketState('test-provider', 'BTC/USDT', {
    mode: 'TRADE_AGGREGATION_MODE',
    intervals: ['1m'],
    watermarkUs: 5_000_000,   // 5 s
    closedCandlesCapacity: 10,
    recentTradesCapacity: 20,
    lruCapacity: 100,
  });
}

// 1 minute = 60 000 000 µs
const ONE_MIN_US = 60_000_000;

// ── tests ─────────────────────────────────────────────────────────────────────

describe('MarketState snapshot/restore', () => {
  beforeEach(() => { tradeSeq = 0; });

  // ──────────────────────────────────────────────────────────────────────────
  test('round-trip: getSnapshot → restoreSnapshot → getSnapshot is identical', () => {
    const ms = makeState();

    // Push one full candle (by watermark) + one forming trade
    const base = 0;
    ms.applyTrade(makeTrade(base, '30000.00', '1.0'));
    ms.applyTrade(makeTrade(base + 30_000_000, '30100.00', '0.5')); // advances watermark past first candle end

    const snap1 = ms.getSnapshot();

    const ms2 = makeState();
    ms2.restoreSnapshot(snap1);
    const snap2 = ms2.getSnapshot();

    // Top-level scalars
    expect(snap2.provider).toBe(snap1.provider);
    expect(snap2.instrument).toBe(snap1.instrument);
    expect(snap2.mode).toBe(snap1.mode);
    expect(snap2.timestamp_us).toBe(snap1.timestamp_us);
    expect(snap2.watermark_time_us).toBe(snap1.watermark_time_us);
    expect(snap2.total_trades).toBe(snap1.total_trades);
    expect(snap2.total_volume).toEqual(snap1.total_volume);
    expect(snap2.total_quote_volume).toEqual(snap1.total_quote_volume);
    expect(snap2.metrics).toEqual(snap1.metrics);
    expect(snap2.seen_event_ids.sort()).toEqual(snap1.seen_event_ids.sort());

    // Closed candles per timeframe
    const tf1 = snap1.timeframes['1m'];
    const tf2 = snap2.timeframes['1m'];
    expect(tf2.closed_candles.length).toBe(tf1.closed_candles.length);
    for (let i = 0; i < tf1.closed_candles.length; i++) {
      expect(tf2.closed_candles[i].event_id).toBe(tf1.closed_candles[i].event_id);
      expect(tf2.closed_candles[i].open).toBe(tf1.closed_candles[i].open);
      expect(tf2.closed_candles[i].close).toBe(tf1.closed_candles[i].close);
      expect(tf2.closed_candles[i].volume).toBe(tf1.closed_candles[i].volume);
      expect(tf2.closed_candles[i].quote_volume).toBe(tf1.closed_candles[i].quote_volume);
      expect(tf2.closed_candles[i].trade_count).toBe(tf1.closed_candles[i].trade_count);
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('continuation equivalence: restored instance produces same candles as uninterrupted instance', () => {
    // Phase A: both instances see the first batch
    const cont = makeState();   // continuous (never interrupted)
    const rest = makeState();   // will be snapshotted then restored

    const base = 0;
    const t1 = makeTrade(base,               '10000.00', '1.000000');
    const t2 = makeTrade(base + 10_000_000,  '10100.00', '0.500000');

    cont.applyTrade(t1);
    cont.applyTrade(t2);
    rest.applyTrade(t1);
    rest.applyTrade(t2);

    // Snapshot and restore
    const snap = rest.getSnapshot();
    const restored = makeState();
    restored.restoreSnapshot(snap);

    // Phase B: both see same new trades (well past the first candle boundary)
    const t3 = makeTrade(base + ONE_MIN_US + 5_000_000 + 1, '10200.00', '2.000000');
    const t4 = makeTrade(base + ONE_MIN_US + 5_000_000 + 2, '10300.00', '0.750000');

    const contFin = cont.applyTrade(t3);
    cont.applyTrade(t4);
    const restFin = restored.applyTrade(t3);
    restored.applyTrade(t4);

    // Finalized candles from Phase B must be identical
    expect(restFin.length).toBe(contFin.length);
    for (let i = 0; i < contFin.length; i++) {
      expect(restFin[i].finalizedCandle.open).toBe(contFin[i].finalizedCandle.open);
      expect(restFin[i].finalizedCandle.close).toBe(contFin[i].finalizedCandle.close);
      expect(restFin[i].finalizedCandle.volume).toBe(contFin[i].finalizedCandle.volume);
      expect(restFin[i].finalizedCandle.quote_volume).toBe(contFin[i].finalizedCandle.quote_volume);
      expect(restFin[i].finalizedCandle.trade_count).toBe(contFin[i].finalizedCandle.trade_count);
    }

    // Total trades must match
    expect(restored.totalTrades).toBe(cont.totalTrades);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('watermark is correctly restored when only a forming candle exists (no closed candles)', () => {
    const ms = makeState();

    // Single trade at t=10s — no candle closed yet (watermark = 10s - 5s = 5s)
    const t = ONE_MIN_US; // 1 minute mark — still in the first bucket, watermark = 1m - 5s
    ms.applyTrade(makeTrade(t, '20000.00', '1.0'));

    const snap = ms.getSnapshot();
    expect(snap.watermark_time_us).toBe(t - 5_000_000);

    const ms2 = makeState();
    ms2.restoreSnapshot(snap);
    const snap2 = ms2.getSnapshot();

    // Watermark must survive restore
    expect(snap2.watermark_time_us).toBe(snap.watermark_time_us);

    // A trade BEFORE the watermark must be rejected
    const lateTrade = makeTrade(snap2.watermark_time_us - 1, '19999.00', '0.1');
    const fin = ms2.applyTrade(lateTrade);
    expect(ms2.metrics.late_trades_rejected).toBe(1);
    expect(fin.length).toBe(0);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('seen_event_ids preserved: re-ingesting old events after restore is ignored', () => {
    const ms = makeState();
    const t1 = makeTrade(0, '1000.00', '1.0');
    ms.applyTrade(t1);

    const snap = ms.getSnapshot();
    const ms2 = makeState();
    ms2.restoreSnapshot(snap);

    // Re-ingest the same trade — must be a duplicate
    ms2.applyTrade(t1);
    expect(ms2.metrics.duplicate_events_ignored).toBe(1);
    expect(ms2.totalTrades).toBe(1); // no increment
  });
});
