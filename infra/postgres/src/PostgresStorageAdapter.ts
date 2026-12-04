import { Pool, PoolConfig } from 'pg';
import * as fs from 'fs/promises';
import * as path from 'path';
import { fileURLToPath } from 'url';
import {
  CanonicalTradeEvent,
  CanonicalCandleEvent,
  PipelineLatencyLog,
} from '@quantforge/event-schema';
import { IStorageAdapter, StorageStats } from '@quantforge/domain';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export class PostgresStorageAdapter implements IStorageAdapter {
  private pool: Pool;

  constructor(config?: PoolConfig | string) {
    if (typeof config === 'string') {
      this.pool = new Pool({ connectionString: config });
    } else {
      this.pool = new Pool(config);
    }
  }

  async connect(): Promise<void> {
    const client = await this.pool.connect();
    client.release();
  }

  async disconnect(): Promise<void> {
    await this.pool.end();
  }

  async runMigrations(): Promise<void> {
    const migrationPath = path.resolve(__dirname, '../migrations/001_initial_market_data.sql');
    const sql = await fs.readFile(migrationPath, 'utf-8');
    await this.pool.query(sql);
    await this.pool.query(
      `INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING`,
      ['001_initial_market_data']
    );
  }

  async persistTrade(trade: CanonicalTradeEvent): Promise<void> {
    const query = `
      INSERT INTO market_trades (
        event_id, provider, instrument, trade_id, price, quantity, quote_quantity,
        side, is_buyer_maker, is_synthetic, event_time, receive_time, process_time
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
      ON CONFLICT (event_id) DO NOTHING;
    `;
    const values = [
      trade.event_id,
      trade.provider,
      trade.instrument,
      trade.trade_id,
      trade.price,
      trade.quantity,
      trade.quote_quantity ?? null,
      trade.side,
      trade.is_buyer_maker,
      trade.is_synthetic,
      trade.timestamps.event_time,
      trade.timestamps.receive_time,
      trade.timestamps.process_time,
    ];
    await this.pool.query(query, values);
  }

  async persistTradesBatch(trades: CanonicalTradeEvent[]): Promise<void> {
    if (trades.length === 0) return;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const query = `
        INSERT INTO market_trades (
          event_id, provider, instrument, trade_id, price, quantity, quote_quantity,
          side, is_buyer_maker, is_synthetic, event_time, receive_time, process_time
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        ON CONFLICT (event_id) DO NOTHING;
      `;
      for (const trade of trades) {
        await client.query(query, [
          trade.event_id,
          trade.provider,
          trade.instrument,
          trade.trade_id,
          trade.price,
          trade.quantity,
          trade.quote_quantity ?? null,
          trade.side,
          trade.is_buyer_maker,
          trade.is_synthetic,
          trade.timestamps.event_time,
          trade.timestamps.receive_time,
          trade.timestamps.process_time,
        ]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async persistCandle(candle: CanonicalCandleEvent): Promise<void> {
    const query = `
      INSERT INTO market_candles (
        event_id, provider, instrument, interval, start_time, end_time,
        open, high, low, close, volume, quote_volume, trade_count, is_closed,
        is_synthetic, event_time, receive_time, process_time
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
      ON CONFLICT (event_id) DO NOTHING;
    `;
    const values = [
      candle.event_id,
      candle.provider,
      candle.instrument,
      candle.interval,
      candle.start_time,
      candle.end_time,
      candle.open,
      candle.high,
      candle.low,
      candle.close,
      candle.volume,
      candle.quote_volume,
      candle.trade_count,
      candle.is_closed,
      candle.is_synthetic,
      candle.timestamps.event_time,
      candle.timestamps.receive_time,
      candle.timestamps.process_time,
    ];
    await this.pool.query(query, values);
  }

  async persistCandlesBatch(candles: CanonicalCandleEvent[]): Promise<void> {
    if (candles.length === 0) return;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const query = `
        INSERT INTO market_candles (
          event_id, provider, instrument, interval, start_time, end_time,
          open, high, low, close, volume, quote_volume, trade_count, is_closed,
          is_synthetic, event_time, receive_time, process_time
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
        ON CONFLICT (event_id) DO NOTHING;
      `;
      for (const candle of candles) {
        await client.query(query, [
          candle.event_id,
          candle.provider,
          candle.instrument,
          candle.interval,
          candle.start_time,
          candle.end_time,
          candle.open,
          candle.high,
          candle.low,
          candle.close,
          candle.volume,
          candle.quote_volume,
          candle.trade_count,
          candle.is_closed,
          candle.is_synthetic,
          candle.timestamps.event_time,
          candle.timestamps.receive_time,
          candle.timestamps.process_time,
        ]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async persistLatencyLog(log: PipelineLatencyLog): Promise<void> {
    const query = `
      INSERT INTO pipeline_latency_log (
        event_id, component, event_type, ingestion_latency_us, normalization_latency_us, total_latency_us, recorded_at
      ) VALUES ($1, $2, $3, $4, $5, $6, $7);
    `;
    await this.pool.query(query, [
      log.event_id,
      log.component,
      log.event_type,
      log.ingestion_latency_us,
      log.normalization_latency_us,
      log.total_latency_us,
      log.recorded_at,
    ]);
  }

  async persistLatencyLogsBatch(logs: PipelineLatencyLog[]): Promise<void> {
    if (logs.length === 0) return;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const query = `
        INSERT INTO pipeline_latency_log (
          event_id, component, event_type, ingestion_latency_us, normalization_latency_us, total_latency_us, recorded_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7);
      `;
      for (const log of logs) {
        await client.query(query, [
          log.event_id,
          log.component,
          log.event_type,
          log.ingestion_latency_us,
          log.normalization_latency_us,
          log.total_latency_us,
          log.recorded_at,
        ]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getCandles(
    instrument: string,
    interval: string,
    startTime: number,
    endTime: number
  ): Promise<CanonicalCandleEvent[]> {
    const query = `
      SELECT * FROM market_candles
      WHERE instrument = $1 AND interval = $2 AND start_time >= $3 AND start_time <= $4
      ORDER BY start_time ASC;
    `;
    const res = await this.pool.query(query, [instrument, interval, startTime, endTime]);
    return res.rows.map((r) => ({
      event_id: r.event_id,
      provider: r.provider,
      instrument: r.instrument,
      event_type: 'CANDLE',
      timestamps: {
        event_time: Number(r.event_time),
        receive_time: Number(r.receive_time),
        process_time: Number(r.process_time),
      },
      is_synthetic: r.is_synthetic,
      interval: r.interval,
      start_time: Number(r.start_time),
      end_time: Number(r.end_time),
      open: String(r.open),
      high: String(r.high),
      low: String(r.low),
      close: String(r.close),
      volume: String(r.volume),
      quote_volume: String(r.quote_volume),
      trade_count: Number(r.trade_count),
      is_closed: r.is_closed,
    }));
  }

  async getTrades(
    instrument: string,
    startTime: number,
    endTime: number
  ): Promise<CanonicalTradeEvent[]> {
    const query = `
      SELECT * FROM market_trades
      WHERE instrument = $1 AND event_time >= $2 AND event_time <= $3
      ORDER BY event_time ASC;
    `;
    const res = await this.pool.query(query, [instrument, startTime, endTime]);
    return res.rows.map((r) => ({
      event_id: r.event_id,
      provider: r.provider,
      instrument: r.instrument,
      event_type: 'TRADE',
      timestamps: {
        event_time: Number(r.event_time),
        receive_time: Number(r.receive_time),
        process_time: Number(r.process_time),
      },
      is_synthetic: r.is_synthetic,
      trade_id: r.trade_id,
      price: String(r.price),
      quantity: String(r.quantity),
      quote_quantity: r.quote_quantity ? String(r.quote_quantity) : undefined,
      side: r.side,
      is_buyer_maker: r.is_buyer_maker,
    }));
  }

  async getLatencyLogs(
    startTime: number,
    endTime: number
  ): Promise<PipelineLatencyLog[]> {
    const query = `
      SELECT * FROM pipeline_latency_log
      WHERE recorded_at >= $1 AND recorded_at <= $2
      ORDER BY recorded_at ASC;
    `;
    const res = await this.pool.query(query, [startTime, endTime]);
    return res.rows.map((r) => ({
      id: String(r.id),
      event_id: r.event_id,
      component: r.component,
      event_type: r.event_type,
      ingestion_latency_us: Number(r.ingestion_latency_us),
      normalization_latency_us: Number(r.normalization_latency_us),
      total_latency_us: Number(r.total_latency_us),
      recorded_at: Number(r.recorded_at),
    }));
  }

  async getStats(): Promise<StorageStats> {
    const tradesRes = await this.pool.query('SELECT COUNT(*) FROM market_trades');
    const candlesRes = await this.pool.query('SELECT COUNT(*) FROM market_candles');
    const latencyRes = await this.pool.query('SELECT COUNT(*) FROM pipeline_latency_log');
    return {
      tradesCount: parseInt(tradesRes.rows[0].count, 10),
      candlesCount: parseInt(candlesRes.rows[0].count, 10),
      latencyLogsCount: parseInt(latencyRes.rows[0].count, 10),
    };
  }
}
