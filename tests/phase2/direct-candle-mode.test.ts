import { describe, it, expect } from 'vitest';
import { MarketState } from '../../services/market-state/src/index.js';
import { CanonicalCandleEvent, CanonicalTradeEvent } from '@quantforge/event-schema';

describe('Direct Candle Ingestion Mode & Mode Isolation', () => {
  it('stores closed candles directly into closedCandles ring buffer in DIRECT_CANDLE_MODE', () => {
    const state = new MarketState('file', 'BTC/USDT', {
      mode: 'DIRECT_CANDLE_MODE',
      closedCandlesCapacity: 100,
    });

    const candle: CanonicalCandleEvent = {
      event_id: 'cndl_001',
      provider: 'file',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      timestamps: {
        event_time: 60_000_000,
        receive_time: 60_000_100,
        process_time: 60_000_200,
      },
      is_synthetic: false,
      interval: '1m',
      start_time: 0,
      end_time: 60_000_000,
      open: '50000.00',
      high: '50200.00',
      low: '49800.00',
      close: '50100.00',
      volume: '15.50000000',
      quote_volume: '776550.00',
      trade_count: 42,
      is_closed: true,
    };

    state.applyCandle(candle);

    const closed = state.getClosedCandles('1m');
    expect(closed.length).toBe(1);
    expect(closed[0].event_id).toBe('cndl_001');
    expect(closed[0].close).toBe('50100.00');
    expect(state.lastEventTimeUs).toBe(60_000_000);
  });

  it('rejects trade ingestion when configured in DIRECT_CANDLE_MODE', () => {
    const state = new MarketState('file', 'BTC/USDT', { mode: 'DIRECT_CANDLE_MODE' });

    const trade: CanonicalTradeEvent = {
      event_id: 'trd_001',
      provider: 'file',
      instrument: 'BTC/USDT',
      event_type: 'TRADE',
      timestamps: { event_time: 1000, receive_time: 1100, process_time: 1200 },
      is_synthetic: false,
      trade_id: 't1',
      price: '50000.00',
      quantity: '1.0',
      side: 'BUY',
      is_buyer_maker: false,
    };

    expect(() => state.applyTrade(trade)).toThrow(/cannot ingest trade in DIRECT_CANDLE_MODE/);
  });

  it('rejects direct candle ingestion when configured in TRADE_AGGREGATION_MODE', () => {
    const state = new MarketState('mock', 'BTC/USDT', { mode: 'TRADE_AGGREGATION_MODE' });

    const candle: CanonicalCandleEvent = {
      event_id: 'cndl_002',
      provider: 'mock',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      timestamps: { event_time: 1000, receive_time: 1100, process_time: 1200 },
      is_synthetic: true,
      interval: '1m',
      start_time: 0,
      end_time: 1000,
      open: '50000.00',
      high: '50000.00',
      low: '50000.00',
      close: '50000.00',
      volume: '1.0',
      quote_volume: '50000.00',
      trade_count: 1,
      is_closed: true,
    };

    expect(() => state.applyCandle(candle)).toThrow(/cannot ingest direct candle in TRADE_AGGREGATION_MODE/);
  });
});
