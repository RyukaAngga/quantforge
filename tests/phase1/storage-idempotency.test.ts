import { describe, it, expect, beforeEach } from 'vitest';
import { InMemoryStorageAdapter } from '../../infra/postgres/src/index.js';
import { CanonicalTradeEvent, CanonicalCandleEvent } from '../../packages/event-schema/src/index.js';

describe('Storage Adapter & Idempotency', () => {
  let storage: InMemoryStorageAdapter;

  beforeEach(async () => {
    storage = new InMemoryStorageAdapter();
    await storage.connect();
    await storage.runMigrations();
  });

  it('guarantees idempotent trade insertion without duplicate rows or errors', async () => {
    const trade: CanonicalTradeEvent = {
      event_id: 'evt_trd_unique_001',
      provider: 'mock',
      instrument: 'BTC/USDT',
      event_type: 'TRADE',
      timestamps: {
        event_time: 1700000000000000,
        receive_time: 1700000000000100,
        process_time: 1700000000000200,
      },
      is_synthetic: true,
      trade_id: 'trd_001',
      price: '50000.00',
      quantity: '1.00000',
      side: 'BUY',
      is_buyer_maker: false,
    };

    // Insert first time
    await storage.persistTrade(trade);
    let stats = await storage.getStats();
    expect(stats.tradesCount).toBe(1);

    // Insert second time with identical event_id
    await storage.persistTrade(trade);
    stats = await storage.getStats();
    expect(stats.tradesCount).toBe(1); // Idempotent: no duplicate added

    // Batch insert containing duplicate
    await storage.persistTradesBatch([trade, trade]);
    stats = await storage.getStats();
    expect(stats.tradesCount).toBe(1);
  });

  it('enforces candle bucket uniqueness and allows idempotent insertion', async () => {
    const candle1: CanonicalCandleEvent = {
      event_id: 'evt_cndl_001',
      provider: 'mock',
      instrument: 'BTC/USDT',
      event_type: 'CANDLE',
      timestamps: {
        event_time: 1700000060000000,
        receive_time: 1700000060000500,
        process_time: 1700000060000700,
      },
      is_synthetic: true,
      interval: '1m',
      start_time: 1700000000000000,
      end_time: 1700000060000000,
      open: '50000.00',
      high: '50100.00',
      low: '49900.00',
      close: '50050.00',
      volume: '5.00000',
      quote_volume: '250000.00',
      trade_count: 50,
      is_closed: true,
    };

    await storage.persistCandle(candle1);
    let stats = await storage.getStats();
    expect(stats.candlesCount).toBe(1);

    // Re-insert exact same candle
    await storage.persistCandle(candle1);
    stats = await storage.getStats();
    expect(stats.candlesCount).toBe(1);

    // Query by range
    const retrieved = await storage.getCandles(
      'BTC/USDT',
      '1m',
      1700000000000000,
      1700000060000000
    );
    expect(retrieved.length).toBe(1);
    expect(retrieved[0].event_id).toBe('evt_cndl_001');
    expect(retrieved[0].close).toBe('50050.00');
  });

  it('records pipeline latency telemetry logs', async () => {
    await storage.persistLatencyLog({
      event_id: 'evt_lat_001',
      component: 'normalizer',
      event_type: 'TRADE',
      ingestion_latency_us: 150,
      normalization_latency_us: 45,
      total_latency_us: 195,
      recorded_at: 1700000000000200,
    });

    const stats = await storage.getStats();
    expect(stats.latencyLogsCount).toBe(1);

    const logs = await storage.getLatencyLogs(1700000000000000, 1700000000000500);
    expect(logs.length).toBe(1);
    expect(logs[0].total_latency_us).toBe(195);
  });
});
