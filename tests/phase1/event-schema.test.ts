import { describe, it, expect } from 'vitest';
import {
  validateTradeEvent,
  validateCandleEvent,
  safeValidateTradeEvent,
  safeValidateCandleEvent,
  CanonicalTradeEvent,
  CanonicalCandleEvent,
} from '../../packages/event-schema/src/index.js';

describe('Event Schema Validation', () => {
  it('validates a correct CanonicalTradeEvent with exact decimal strings', () => {
    const validTrade: CanonicalTradeEvent = {
      event_id: 'evt_trd_001',
      provider: 'mock',
      instrument: 'BTC/USDT',
      event_type: 'TRADE',
      timestamps: {
        event_time: 1700000000000000,
        receive_time: 1700000000000500,
        process_time: 1700000000000700,
      },
      is_synthetic: true,
      trade_id: 'trd_1001',
      price: '50123.45',
      quantity: '0.12345',
      quote_quantity: '6187.74',
      side: 'BUY',
      is_buyer_maker: false,
    };

    const parsed = validateTradeEvent(validTrade);
    expect(parsed.price).toBe('50123.45');
    expect(parsed.quantity).toBe('0.12345');
    expect(typeof parsed.price).toBe('string');
  });

  it('rejects malformed trade with negative price or invalid decimal format', () => {
    const invalidTrade = {
      event_id: 'evt_trd_002',
      provider: 'mock',
      instrument: 'BTC/USDT',
      event_type: 'TRADE',
      timestamps: {
        event_time: 1000,
        receive_time: 2000,
        process_time: 3000,
      },
      is_synthetic: true,
      trade_id: 'trd_1002',
      price: '-50000.00', // Invalid negative price
      quantity: '1.0',
      side: 'BUY',
      is_buyer_maker: false,
    };

    const result = safeValidateTradeEvent(invalidTrade);
    expect(result.success).toBe(false);
  });

  it('validates a correct CanonicalCandleEvent', () => {
    const validCandle: CanonicalCandleEvent = {
      event_id: 'evt_cndl_001',
      provider: 'mock',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      timestamps: {
        event_time: 1700000060000000,
        receive_time: 1700000060001000,
        process_time: 1700000060001500,
      },
      is_synthetic: true,
      interval: '1m',
      start_time: 1700000000000000,
      end_time: 1700000060000000,
      open: '50000.00',
      high: '50100.50',
      low: '49950.25',
      close: '50075.10',
      volume: '15.45000',
      quote_volume: '773500.00',
      trade_count: 142,
      is_closed: true,
    };

    const parsed = validateCandleEvent(validCandle);
    expect(parsed.interval).toBe('1m');
    expect(parsed.trade_count).toBe(142);
    expect(parsed.start_time).toBeLessThan(parsed.end_time);
  });

  it('rejects candle when start_time >= end_time', () => {
    const invalidCandle = {
      event_id: 'evt_cndl_002',
      provider: 'mock',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      timestamps: {
        event_time: 2000,
        receive_time: 2500,
        process_time: 3000,
      },
      is_synthetic: true,
      interval: '1m',
      start_time: 5000,
      end_time: 4000, // Error: end_time < start_time
      open: '50000.00',
      high: '50100.00',
      low: '49900.00',
      close: '50050.00',
      volume: '1.0',
      quote_volume: '50000.00',
      trade_count: 10,
      is_closed: true,
    };

    const result = safeValidateCandleEvent(invalidCandle);
    expect(result.success).toBe(false);
  });

  it('preserves exact string representation across JSON serialization and deserialization', () => {
    const original: CanonicalTradeEvent = {
      event_id: 'evt_trd_roundtrip',
      provider: 'mock',
      instrument: 'BTC/USDT',
      event_type: 'TRADE',
      timestamps: {
        event_time: 1700000000000000,
        receive_time: 1700000000000100,
        process_time: 1700000000000200,
      },
      is_synthetic: true,
      trade_id: 'trd_roundtrip',
      price: '50123.45678901', // High precision string
      quantity: '0.00000001',   // Satoshi precision string
      quote_quantity: '0.00050123',
      side: 'SELL',
      is_buyer_maker: true,
    };

    const serialized = JSON.stringify(original);
    const deserialized = JSON.parse(serialized);
    const validated = validateTradeEvent(deserialized);

    expect(validated.price).toBe('50123.45678901');
    expect(validated.quantity).toBe('0.00000001');
    expect(validated).toEqual(original);
  });
});
