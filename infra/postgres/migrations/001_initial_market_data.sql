-- QuantForge Database Migration 001: Initial Market Data & Telemetry Schema
-- All timestamps and latencies are strictly in microseconds UTC (BIGINT).
-- Financial quantities are stored in exact NUMERIC formats.

CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(64) PRIMARY KEY,
    applied_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Normalized Market Trades Table
CREATE TABLE IF NOT EXISTS market_trades (
    event_id VARCHAR(64) PRIMARY KEY,
    provider VARCHAR(32) NOT NULL,
    instrument VARCHAR(32) NOT NULL,
    trade_id VARCHAR(64) NOT NULL,
    price NUMERIC(20, 8) NOT NULL,
    quantity NUMERIC(24, 8) NOT NULL,
    quote_quantity NUMERIC(24, 8),
    side VARCHAR(8) NOT NULL CHECK (side IN ('BUY', 'SELL', 'UNKNOWN')),
    is_buyer_maker BOOLEAN NOT NULL DEFAULT FALSE,
    is_synthetic BOOLEAN NOT NULL DEFAULT FALSE,
    event_time BIGINT NOT NULL,       -- UTC microseconds
    receive_time BIGINT NOT NULL,     -- UTC microseconds
    process_time BIGINT NOT NULL,     -- UTC microseconds
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_trades_inst_time 
ON market_trades (instrument, event_time ASC);

CREATE INDEX IF NOT EXISTS idx_trades_provider_trade_id 
ON market_trades (provider, trade_id);

-- Normalized Market Candles Table
CREATE TABLE IF NOT EXISTS market_candles (
    id BIGSERIAL PRIMARY KEY,
    event_id VARCHAR(64) NOT NULL UNIQUE, -- Canonical event identity
    provider VARCHAR(32) NOT NULL,
    instrument VARCHAR(32) NOT NULL,
    interval VARCHAR(16) NOT NULL,
    start_time BIGINT NOT NULL,       -- Period start (UTC microseconds)
    end_time BIGINT NOT NULL,         -- Period end (UTC microseconds)
    open NUMERIC(20, 8) NOT NULL,
    high NUMERIC(20, 8) NOT NULL,
    low NUMERIC(20, 8) NOT NULL,
    close NUMERIC(20, 8) NOT NULL,
    volume NUMERIC(24, 8) NOT NULL,
    quote_volume NUMERIC(24, 8) NOT NULL,
    trade_count INTEGER NOT NULL,
    is_closed BOOLEAN NOT NULL DEFAULT TRUE,
    is_synthetic BOOLEAN NOT NULL DEFAULT FALSE,
    event_time BIGINT NOT NULL,       -- UTC microseconds
    receive_time BIGINT NOT NULL,     -- UTC microseconds
    process_time BIGINT NOT NULL,     -- UTC microseconds
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_candle_bucket UNIQUE (provider, instrument, interval, start_time)
);

CREATE INDEX IF NOT EXISTS idx_candles_inst_interval_time 
ON market_candles (instrument, interval, start_time ASC);

-- Pipeline Latency Telemetry Table
CREATE TABLE IF NOT EXISTS pipeline_latency_log (
    id BIGSERIAL PRIMARY KEY,
    event_id VARCHAR(64) NOT NULL,
    component VARCHAR(32) NOT NULL,
    event_type VARCHAR(32) NOT NULL,
    ingestion_latency_us BIGINT NOT NULL,     -- Microseconds
    normalization_latency_us BIGINT NOT NULL, -- Microseconds
    total_latency_us BIGINT NOT NULL,         -- Microseconds
    recorded_at BIGINT NOT NULL               -- UTC microseconds
);

CREATE INDEX IF NOT EXISTS idx_latency_time 
ON pipeline_latency_log (recorded_at ASC);
