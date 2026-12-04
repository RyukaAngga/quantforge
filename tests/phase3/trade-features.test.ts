import { describe, test, expect } from 'vitest';
import { TradeFeatureExtractor } from '../../services/feature-engine/src/extractors/TradeFeatureExtractor.js';
import { CanonicalCandleEvent, CanonicalTradeEvent } from '@quantforge/event-schema';

function makeCandle(
  startTime: number,
  endTime: number,
  volume: string,
  quoteVolume: string,
  close: string,
  tradeCount: number = 0
): CanonicalCandleEvent {
  return {
    event_id: `c_${startTime}`,
    provider: 'binance',
    instrument: 'BTC/USDT',
    event_type: 'CANDLE',
    interval: '1m',
    start_time: startTime,
    end_time: endTime,
    open: close,
    high: close,
    low: close,
    close,
    volume,
    quote_volume: quoteVolume,
    trade_count: tradeCount,
    is_closed: true,
    timestamps: {
      event_time: endTime,
      receive_time: endTime + 10,
      process_time: endTime + 20,
    },
    is_synthetic: false,
  };
}

function makeTrade(
  eventTimeUs: number,
  price: string,
  quantity: string,
  side: 'BUY' | 'SELL' | 'UNKNOWN'
): CanonicalTradeEvent {
  return {
    event_id: `t_${eventTimeUs}`,
    provider: 'binance',
    instrument: 'BTC/USDT',
    event_type: 'TRADE',
    trade_id: `tid_${eventTimeUs}`,
    timestamps: {
      event_time: eventTimeUs,
      receive_time: eventTimeUs + 10,
      process_time: eventTimeUs + 20,
    },
    is_synthetic: false,
    price,
    quantity,
    quote_quantity: (Number.parseFloat(price) * Number.parseFloat(quantity)).toFixed(2),
    side,
    is_buyer_maker: side === 'SELL',
  };
}

describe('TradeFeatureExtractor (Trade Features & Volume Consistency)', () => {
  const extractor = new TradeFeatureExtractor();

  // ──────────────────────────────────────────────────────────────────────────
  test('1. Accurate Trade Metrics Extraction (Buy ratio, Imbalance, VWAP, Avg size)', () => {
    const candle = makeCandle(1000, 2000, '10.0', '1000.0', '105.0', 3);
    const trades: CanonicalTradeEvent[] = [
      makeTrade(1200, '100.0', '6.0', 'BUY'),
      makeTrade(1500, '100.0', '3.0', 'SELL'),
      makeTrade(1800, '100.0', '1.0', 'UNKNOWN'),
    ];

    const feat = extractor.extract(candle, trades);

    expect(feat.trade_count).toBe(3);
    expect(feat.buy_volume_ratio).toBeCloseTo(0.60, 8); // 6.0 / 10.0
    expect(feat.volume_imbalance).toBeCloseTo(0.30, 8);  // (6.0 - 3.0) / 10.0
    expect(feat.average_trade_size).toBeCloseTo(10.0 / 3, 8);
    expect(feat.vwap).toBeCloseTo(100.0, 8);             // 1000.0 / 10.0
    expect(feat.vwap_deviation).toBeCloseTo(0.05, 8);   // (105.0 - 100.0) / 100.0
    expect(feat.is_volume_consistent).toBe(true);
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('2. Zero-Trade Candle handling (Produces null average trade size, not NaN or 0.0)', () => {
    const candle = makeCandle(1000, 2000, '0.0', '0.0', '100.0', 0);
    const feat = extractor.extract(candle, []);

    expect(feat.trade_count).toBeNull();
    expect(feat.average_trade_size).toBeNull();
    expect(feat.buy_volume_ratio).toBeNull();
    expect(feat.volume_imbalance).toBeNull();
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('3. Zero-Volume Candle handling (Produces null VWAP & deviation)', () => {
    const candle = makeCandle(1000, 2000, '0.0', '0.0', '100.0', 0);
    const feat = extractor.extract(candle);

    expect(feat.vwap).toBeNull();
    expect(feat.vwap_deviation).toBeNull();
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('4. Volume Invariant Violation detection (V_buy + V_sell > V_base * (1 + 1e-9))', () => {
    const candle = makeCandle(1000, 2000, '10.0', '1000.0', '100.0', 2);
    // Combined buy (7.0) + sell (5.0) = 12.0 > 10.0 base volume
    const invalidTrades: CanonicalTradeEvent[] = [
      makeTrade(1200, '100.0', '7.0', 'BUY'),
      makeTrade(1500, '100.0', '5.0', 'SELL'),
    ];

    const feat = extractor.extract(candle, invalidTrades);

    expect(feat.is_volume_consistent).toBe(false);
    expect(feat.buy_volume_ratio).toBeNull();
    expect(feat.volume_imbalance).toBeNull();
  });

  // ──────────────────────────────────────────────────────────────────────────
  test('5. Temporal Filter: Ignores trades outside [start_time, end_time)', () => {
    const candle = makeCandle(1000, 2000, '5.0', '500.0', '100.0', 1);
    const trades: CanonicalTradeEvent[] = [
      makeTrade(999, '100.0', '10.0', 'BUY'),  // Before start_time -> ignored
      makeTrade(1500, '100.0', '5.0', 'BUY'),  // In window -> counted
      makeTrade(2000, '100.0', '10.0', 'BUY'), // At end_time (exclusive) -> ignored
    ];

    const feat = extractor.extract(candle, trades);

    expect(feat.trade_count).toBe(1);
    expect(feat.buy_volume_ratio).toBeCloseTo(1.0, 8);
    expect(feat.is_volume_consistent).toBe(true);
  });
});
