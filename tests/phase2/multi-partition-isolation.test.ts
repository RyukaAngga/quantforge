/**
 * Multi-partition isolation tests for MarketStateStore.
 *
 * Invariants under test:
 *  1. Different instruments on the same provider have fully isolated state.
 *  2. Same instrument on different providers have fully isolated state.
 *  3. Different timeframes within one instrument are fully isolated.
 *  4. resetAll() resets all partitions without cross-contamination.
 *  5. Events ingested for one partition do not appear in another partition's recent-trades
 *     buffer or closed-candles buffer.
 */

import { describe, test, expect, beforeEach } from 'vitest';
import { MarketStateStore } from '../../services/market-state/src/state/MarketStateStore.js';
import { CanonicalTradeEvent, CanonicalCandleEvent } from '@quantforge/event-schema';

let seq = 0;

function makeTrade(
  provider: string,
  instrument: string,
  eventTimeUs: number,
  price: string,
  quantity: string
): CanonicalTradeEvent {
  seq++;
  return {
    event_id: `iso_trade_${seq}`,
    provider,
    instrument,
    event_type: 'TRADE',
    timestamps: {
      event_time: eventTimeUs,
      receive_time: eventTimeUs + 50,
      process_time: eventTimeUs + 100,
    },
    is_synthetic: false,
    trade_id: `iso_tid_${seq}`,
    price,
    quantity,
    side: 'BUY',
    is_buyer_maker: false,
  };
}

function makeDirectCandle(
  provider: string,
  instrument: string,
  interval: string,
  startUs: number,
  endUs: number
): CanonicalCandleEvent {
  seq++;
  return {
    event_id: `iso_cndl_${seq}`,
    provider,
    instrument,
    event_type: 'CANDLE',
    timestamps: {
      event_time: endUs,
      receive_time: endUs + 50,
      process_time: endUs + 100,
    },
    is_synthetic: false,
    interval,
    start_time: startUs,
    end_time: endUs,
    open: '1000.00',
    high: '1010.00',
    low: '990.00',
    close: '1005.00',
    volume: '5.0',
    quote_volume: '5025.00',
    trade_count: 3,
    is_closed: true,
  };
}

describe('Multi-partition isolation', () => {
  beforeEach(() => { seq = 0; });

  // ──────────────────────────────────────────────────────────────────────────
  test('different instruments on same provider are fully isolated', () => {
    const store = new MarketStateStore({ mode: 'TRADE_AGGREGATION_MODE' });

    const btcTrade = makeTrade('binance', 'BTC/USDT', 1_000_000, '30000.00', '1.0');
    const ethTrade = makeTrade('binance', 'ETH/USDT', 2_000_000, '2000.00', '5.0');

    store.ingestTrade(btcTrade);
    store.ingestTrade(ethTrade);

    const btcState = store.getState('binance', 'BTC/USDT')!;
    const ethState = store.getState('binance', 'ETH/USDT')!;

    expect(btcState).toBeDefined();
    expect(ethState).toBeDefined();

    // Total trade counts are partitioned
    expect(btcState.totalTrades).toBe(1);
    expect(ethState.totalTrades).toBe(1);

    // Recent trades don't bleed across partitions
    const btcRecent = btcState.getRecentTrades();
    const ethRecent = ethState.getRecentTrades();

    expect(btcRecent).toHaveLength(1);
    expect(ethRecent).toHaveLength(1);
    expect(btcRecent[0].instrument).toBe('BTC/USDT');
    expect(ethRecent[0].instrument).toBe('ETH/USDT');
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('same instrument on different providers are fully isolated', () => {
    const store = new MarketStateStore({ mode: 'TRADE_AGGREGATION_MODE' });

    const bin = makeTrade('binance', 'BTC/USDT', 1_000_000, '30000.00', '1.0');
    const kra = makeTrade('kraken',  'BTC/USDT', 1_000_000, '30001.00', '2.0');

    store.ingestTrade(bin);
    store.ingestTrade(kra);

    const binState = store.getState('binance', 'BTC/USDT')!;
    const kraState = store.getState('kraken', 'BTC/USDT')!;

    expect(binState.totalTrades).toBe(1);
    expect(kraState.totalTrades).toBe(1);

    // Volumes must be per-provider
    expect(binState.getRecentTrades()[0].quantity).toBe('1.0');
    expect(kraState.getRecentTrades()[0].quantity).toBe('2.0');
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('different timeframes within one instrument do not bleed candles', () => {
    const store = new MarketStateStore({
      mode: 'TRADE_AGGREGATION_MODE',
      intervals: ['5s', '1m'],
    });

    // Two trades 10 seconds apart — triggers finalization for 5s bucket but NOT 1m bucket
    const t1 = makeTrade('binance', 'BTC/USDT', 0,          '50000.00', '1.0');
    const t2 = makeTrade('binance', 'BTC/USDT', 10_000_001, '50100.00', '0.5'); // watermark > 5s

    store.ingestTrade(t1);
    store.ingestTrade(t2);

    const state = store.getState('binance', 'BTC/USDT')!;

    const closed5s = state.getClosedCandles('5s');
    const closed1m = state.getClosedCandles('1m');

    // At t=10s watermark=5s: 5s bucket [0, 5s) should be finalized
    expect(closed5s.length).toBeGreaterThan(0);
    // 1m bucket [0, 60s) has NOT been finalized yet (watermark=5s < 60s)
    expect(closed1m.length).toBe(0);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('resetAll() clears all partitions independently', () => {
    const store = new MarketStateStore({ mode: 'TRADE_AGGREGATION_MODE' });

    const t1 = makeTrade('binance', 'BTC/USDT', 1_000_000, '30000.00', '1.0');
    const t2 = makeTrade('binance', 'ETH/USDT', 2_000_000, '2000.00',  '5.0');

    store.ingestTrade(t1);
    store.ingestTrade(t2);

    store.resetAll();

    const btcState = store.getState('binance', 'BTC/USDT');
    const ethState = store.getState('binance', 'ETH/USDT');

    // After resetAll, getState may return undefined or a zeroed instance
    if (btcState) {
      expect(btcState.totalTrades).toBe(0);
      expect(btcState.latestTrade).toBeNull();
    }
    if (ethState) {
      expect(ethState.totalTrades).toBe(0);
      expect(ethState.latestTrade).toBeNull();
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('DIRECT_CANDLE_MODE and TRADE_AGGREGATION_MODE partitions coexist without contamination', () => {
    const store = new MarketStateStore({ mode: 'TRADE_AGGREGATION_MODE' });

    // Register a DIRECT_CANDLE_MODE partition for ETH/USDT
    store.getOrCreateState('binance', 'ETH/USDT', 'DIRECT_CANDLE_MODE');

    // BTC stays in TRADE_AGGREGATION_MODE
    const btcTrade = makeTrade('binance', 'BTC/USDT', 5_000_000, '30000.00', '1.0');
    store.ingestTrade(btcTrade);

    // Ingest a direct candle for ETH/USDT
    const ethCandle = makeDirectCandle(
      'binance', 'ETH/USDT', '1m',
      0, 60_000_000
    );
    store.ingestCandle(ethCandle);

    const btcState = store.getState('binance', 'BTC/USDT')!;
    const ethState = store.getState('binance', 'ETH/USDT')!;

    expect(btcState.mode).toBe('TRADE_AGGREGATION_MODE');
    expect(ethState.mode).toBe('DIRECT_CANDLE_MODE');

    // BTC has a trade, ETH does not
    expect(btcState.totalTrades).toBe(1);

    // ETH has a closed 1m candle, BTC does not
    const ethClosed = ethState.getClosedCandles('1m');
    expect(ethClosed.length).toBe(1);
    const btcClosed = btcState.getClosedCandles('1m');
    expect(btcClosed.length).toBe(0);
  });
});
