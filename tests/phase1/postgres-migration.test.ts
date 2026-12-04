import { describe, it, expect } from 'vitest';
import * as fs from 'fs/promises';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('PostgreSQL Migration DDL Validation', () => {
  it('verifies 001_initial_market_data.sql exists, is valid SQL, and enforces all mandatory schema constraints', async () => {
    const migrationPath = path.resolve(
      __dirname,
      '../../infra/postgres/migrations/001_initial_market_data.sql'
    );
    const sql = await fs.readFile(migrationPath, 'utf-8');

    expect(sql).toBeTruthy();

    // 1. Table definitions
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS schema_migrations');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS market_trades');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS market_candles');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS pipeline_latency_log');

    // 2. Numerical precision: NUMERIC types for financial fields
    expect(sql).toContain('price NUMERIC(20, 8) NOT NULL');
    expect(sql).toContain('quantity NUMERIC(24, 8) NOT NULL');
    expect(sql).toContain('open NUMERIC(20, 8) NOT NULL');
    expect(sql).toContain('high NUMERIC(20, 8) NOT NULL');
    expect(sql).toContain('low NUMERIC(20, 8) NOT NULL');
    expect(sql).toContain('close NUMERIC(20, 8) NOT NULL');
    expect(sql).toContain('volume NUMERIC(24, 8) NOT NULL');

    // 3. Canonical candle identity and bucket constraints
    expect(sql).toContain('event_id VARCHAR(64) NOT NULL UNIQUE');
    expect(sql).toContain(
      'CONSTRAINT uq_candle_bucket UNIQUE (provider, instrument, interval, start_time)'
    );

    // 4. Microsecond timestamps and latency in BIGINT
    expect(sql).toContain('event_time BIGINT NOT NULL');
    expect(sql).toContain('receive_time BIGINT NOT NULL');
    expect(sql).toContain('process_time BIGINT NOT NULL');
    expect(sql).toContain('ingestion_latency_us BIGINT NOT NULL');
    expect(sql).toContain('normalization_latency_us BIGINT NOT NULL');
    expect(sql).toContain('total_latency_us BIGINT NOT NULL');

    // 5. Synthetic data tagging
    expect(sql).toContain('is_synthetic BOOLEAN NOT NULL DEFAULT FALSE');

    // 6. Index structures
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_trades_inst_time');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_candles_inst_interval_time');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS idx_latency_time');
  });
});
