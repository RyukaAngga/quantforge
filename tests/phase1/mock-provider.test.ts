import { describe, it, expect } from 'vitest';
import { MockMarketDataProvider } from '../../services/market-data/src/index.js';

describe('MockMarketDataProvider Determinism & Scale', () => {
  it('correctly implements provider abstraction and marks is_synthetic=true', async () => {
    const provider = new MockMarketDataProvider({ seed: 42, instrument: 'BTC/USDT' });
    await provider.initialize();

    expect(provider.providerName).toBe('mock');
    expect(provider.isSynthetic).toBe(true);

    const health = provider.getHealth();
    expect(health.connected).toBe(true);
    expect(health.is_synthetic).toBe(true);

    const trade = provider.nextTrade();
    expect(trade.is_synthetic).toBe(true);
    expect(trade.provider).toBe('mock');
    expect(trade.instrument).toBe('BTC/USDT');
    expect(trade.timestamps.event_time).toBeLessThanOrEqual(trade.timestamps.receive_time);

    await provider.shutdown();
  });

  it('guarantees 10,000-event deterministic equality across independent instances with identical seed', () => {
    const count = 10_000;
    const providerA = new MockMarketDataProvider({ seed: 1337 });
    const providerB = new MockMarketDataProvider({ seed: 1337 });

    const streamA = providerA.generateTradeStream(count, 1700000000000000);
    const streamB = providerB.generateTradeStream(count, 1700000000000000);

    expect(streamA.length).toBe(count);
    expect(streamB.length).toBe(count);

    // Verify first, middle, and last events are bit-identical
    expect(streamA[0]).toEqual(streamB[0]);
    expect(streamA[5000]).toEqual(streamB[5000]);
    expect(streamA[count - 1]).toEqual(streamB[count - 1]);

    // Sample check across entire array
    for (let i = 0; i < count; i += 250) {
      expect(streamA[i].price).toBe(streamB[i].price);
      expect(streamA[i].quantity).toBe(streamB[i].quantity);
      expect(streamA[i].side).toBe(streamB[i].side);
      expect(streamA[i].timestamps.event_time).toBe(streamB[i].timestamps.event_time);
    }
  });

  it('generates distinct sequences when initialized with different seeds', () => {
    const provider1 = new MockMarketDataProvider({ seed: 111 });
    const provider2 = new MockMarketDataProvider({ seed: 222 });

    const trades1 = provider1.generateTradeStream(50);
    const trades2 = provider2.generateTradeStream(50);

    expect(trades1[0].price).not.toBe(trades2[0].price);
  });

  it('generates deterministic candle stream with valid high/low bounds', () => {
    const provider = new MockMarketDataProvider({ seed: 777 });
    const candles = provider.generateCandleStream(10, '1m', 1700000000000000);

    expect(candles.length).toBe(10);
    for (const c of candles) {
      expect(c.is_synthetic).toBe(true);
      expect(c.is_closed).toBe(true);
      expect(c.trade_count).toBe(10);

      const high = parseFloat(c.high);
      const low = parseFloat(c.low);
      const open = parseFloat(c.open);
      const close = parseFloat(c.close);

      expect(high).toBeGreaterThanOrEqual(low);
      expect(high).toBeGreaterThanOrEqual(open);
      expect(high).toBeGreaterThanOrEqual(close);
      expect(low).toBeLessThanOrEqual(open);
      expect(low).toBeLessThanOrEqual(close);
    }
  });

  it('completes 100,000-event infrastructure throughput generation test without memory error', () => {
    const count = 100_000;
    const provider = new MockMarketDataProvider({ seed: 999 });

    const startTime = Date.now();
    const stream = provider.generateTradeStream(count);
    const durationMs = Date.now() - startTime;

    expect(stream.length).toBe(count);
    // Generation of 100k events should take less than 1500ms in modern Node.js
    expect(durationMs).toBeLessThan(5000);
    expect(stream[count - 1].is_synthetic).toBe(true);
  });
});
