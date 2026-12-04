# Phase 1 Proposal — Market Data Foundation & Storage Core

This document provides the technical design, module definitions, interfaces, canonical event schemas, database DDL, test strategy, and verification plan for **Phase 1: Market Data Foundation & Storage Core**.

Implementation of Phase 1 will proceed **only after** Phase 0 is reviewed and approved.

---

## 1. Phase 1 Objective & Boundaries

### Primary Objective
Establish the foundational data plumbing of QuantForge:
1. Standardize internal representation of market events via typed canonical schemas.
2. Abstract external market data sources behind clean, provider-agnostic interfaces.
3. Build a fully deterministic `MockMarketDataProvider` capable of synthetic tick and candle generation using an explicit random seed.
4. Implement a `HistoricalFileMarketDataProvider` to ingest CSV/JSON market data without network connectivity.
5. Create PostgreSQL persistence schemas and migration tooling for market events, trades, candles, and system telemetry, with asynchronous non-blocking storage mechanics.
6. Support a lightweight local fallback (e.g. SQLite or in-memory) for test execution when PostgreSQL is not running in the developer's local environment.

### Mandatory Boundaries
- **No live trading, exchange API keys, private keys, or bypass logic.**
- **Realtime signal path will NOT query the database.** Database writes will be queued asynchronously.
- **Provider adapters must be strictly read-only for public market data.**

---

## 2. Directory & Module Plan

```
QuantForge/
├── package.json                          # Root npm workspace configuration
├── tsconfig.json                         # Base TypeScript configuration (strict)
├── .env.example                          # Environment template (no secrets)
├── .gitignore
│
├── packages/
│   ├── event-schema/                     # Canonical event definitions and serializers
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts
│   │       ├── base.ts                   # BaseEvent, Timestamps, LatencyTracker
│   │       ├── trade.ts                  # CanonicalTradeEvent
│   │       ├── candle.ts                 # CanonicalCandleEvent
│   │       ├── heartbeat.ts              # HeartbeatEvent, ConnectionState
│   │       └── validator.ts              # Runtime schema validator / normalizer
│   │
│   ├── domain/                           # Core domain models and abstract interfaces
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts
│   │       ├── provider.ts               # IMarketDataProvider, IRealtimeProvider
│   │       ├── historical.ts             # IHistoricalDataProvider
│   │       ├── storage.ts                # IStorageAdapter, IRepository
│   │       └── types.ts                  # Instrument, Timeframe, Side, OrderBook
│   │
│   └── logging/                          # Structured JSON logger (no secrets)
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           └── logger.ts
│
├── services/
│   └── market-data/                      # Provider adapter implementations
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           ├── mock/
│           │   ├── MockMarketDataProvider.ts # Deterministic synthetic market data
│           │   └── RandomWalkGenerator.ts    # Geometric Brownian Motion with fixed seed
│           └── historical/
│               ├── HistoricalFileProvider.ts # CSV / JSON tick and bar file reader
│               └── CsvParser.ts
│
├── infra/
│   ├── postgres/                         # Database migrations and pool management
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── migrations/
│   │   │   ├── 001_initial_market_data.sql
│   │   │   └── 002_indexes_and_lineage.sql
│   │   └── src/
│   │       ├── index.ts
│   │       ├── connection.ts             # Connection pool manager
│   │       ├── migrator.ts               # Up/down migration runner
│   │       ├── PostgresStorageAdapter.ts # Production storage implementation
│   │       └── InMemoryStorageAdapter.ts # Local test / dev fallback
│   └── docker/                           # Optional docker-compose for PostgreSQL
│       └── docker-compose.yml
│
└── tests/
    └── phase1/
        ├── event-schema.test.ts          # Schema validation and timestamp integrity
        ├── mock-provider.test.ts         # Deterministic seed reproducibility
        ├── historical-loader.test.ts     # Historical CSV parsing accuracy
        ├── storage-idempotency.test.ts   # Duplicate event handling & migrations
        └── latency-tracking.test.ts      # Multi-stage timestamp tracking
```

---

## 3. Canonical Event Schemas

### Base Market Event Interface
Every market event ingested by QuantForge implements `BaseMarketEvent`:

```typescript
export type EventType = 
  | 'TRADE' 
  | 'CANDLE' 
  | 'HEARTBEAT' 
  | 'DISCONNECT' 
  | 'RECONNECT';

export interface EventTimestamps {
  /** Timestamp emitted by the source exchange / generator (UTC microseconds) */
  event_time: number;
  /** Timestamp when local process received the event over network/socket (UTC microseconds) */
  receive_time: number;
  /** Timestamp when normalization and validation completed (UTC microseconds) */
  process_time: number;
}

export interface BaseMarketEvent {
  /** Deterministic UUIDv5 or hash constructed from provider + instrument + source_id + event_time */
  event_id: string;
  /** Source provider, e.g., 'mock', 'binance_public', 'file' */
  provider: string;
  /** Normalized trading pair symbol, e.g. 'BTC/USDT' */
  instrument: string;
  /** Event classification */
  event_type: EventType;
  /** Explicit timestamp vector */
  timestamps: EventTimestamps;
  /** Provider-specific unparsed attributes or auxiliary metrics */
  metadata?: Record<string, unknown>;
}
```

### Canonical Trade Event
```typescript
export type TradeSide = 'BUY' | 'SELL' | 'UNKNOWN';

export interface CanonicalTradeEvent extends BaseMarketEvent {
  event_type: 'TRADE';
  trade_id: string;
  price: number;
  quantity: number;
  quote_quantity?: number;
  side: TradeSide;
  /** Indicates whether the buyer or seller was the aggressor / market taker */
  is_buyer_maker: boolean;
}
```

### Canonical Candle Event
```typescript
export interface CanonicalCandleEvent extends BaseMarketEvent {
  event_type: 'CANDLE';
  interval: string;            // e.g. '1s', '5s', '1m'
  start_time: number;          // Period start (UTC microseconds)
  end_time: number;            // Period end (UTC microseconds)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;              // Base asset volume
  quote_volume: number;        // Quote asset volume (USDT)
  trade_count: number;
  is_closed: boolean;          // True if candle period is finalized
}
```

---

## 4. Provider Interfaces

```typescript
// packages/domain/src/provider.ts

import { BaseMarketEvent, CanonicalTradeEvent, CanonicalCandleEvent } from '@quantforge/event-schema';

export interface ProviderHealth {
  connected: boolean;
  last_heartbeat: number;
  events_received: number;
  latency_ms: number;
}

export interface IMarketDataProvider {
  readonly providerName: string;
  initialize(): Promise<void>;
  shutdown(): Promise<void>;
  getHealth(): ProviderHealth;
}

export interface IRealtimeDataProvider extends IMarketDataProvider {
  subscribeTrades(instrument: string, callback: (trade: CanonicalTradeEvent) => void): Promise<void>;
  subscribeCandles(instrument: string, interval: string, callback: (candle: CanonicalCandleEvent) => void): Promise<void>;
  unsubscribe(instrument: string): Promise<void>;
}

export interface IHistoricalDataProvider extends IMarketDataProvider {
  loadTrades(instrument: string, startTime: number, endTime: number): AsyncIterable<CanonicalTradeEvent>;
  loadCandles(instrument: string, interval: string, startTime: number, endTime: number): Promise<CanonicalCandleEvent[]>;
}
```

---

## 5. Storage Interfaces & Architecture

```typescript
// packages/domain/src/storage.ts

import { CanonicalTradeEvent, CanonicalCandleEvent, BaseMarketEvent } from '@quantforge/event-schema';

export interface IStorageAdapter {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  runMigrations(): Promise<void>;

  /** Asynchronous, buffered, non-blocking persist operations */
  persistTrade(trade: CanonicalTradeEvent): Promise<void>;
  persistTradesBatch(trades: CanonicalTradeEvent[]): Promise<void>;
  persistCandle(candle: CanonicalCandleEvent): Promise<void>;
  persistCandlesBatch(candles: CanonicalCandleEvent[]): Promise<void>;

  /** Query methods for historical retrieval and validation */
  getCandles(instrument: string, interval: string, startTime: number, endTime: number): Promise<CanonicalCandleEvent[]>;
}
```

### Hot-Path Isolation Architecture
To guarantee that database writes never block the realtime event loop:
```
Market Event
    ↓
Normalizer
    ↓
Market State (In-Memory) ───[Hot Path: 0ms DB I/O]───> Feature/Signal Engine
    │
    └──> Memory Ring Buffer / Async Worker Queue
             ↓ (batch flush every 500ms or 1000 items)
         PostgreSQL Storage Adapter
```

---

## 6. Minimum Database Schema (PostgreSQL DDL)

### Migration `001_initial_market_data.sql`

```sql
-- Migration 001: Initial Market Data Schema

CREATE TABLE IF NOT EXISTS schema_migrations (
    version VARCHAR(64) PRIMARY KEY,
    applied_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Normalized Trades Table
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
    event_time BIGINT NOT NULL,       -- Microseconds UTC
    receive_time BIGINT NOT NULL,     -- Microseconds UTC
    process_time BIGINT NOT NULL,     -- Microseconds UTC
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Optimized Time-Series Index
CREATE INDEX IF NOT EXISTS idx_trades_inst_time 
ON market_trades (instrument, event_time ASC);

CREATE INDEX IF NOT EXISTS idx_trades_provider_trade_id 
ON market_trades (provider, trade_id);

-- Normalized Candles Table
CREATE TABLE IF NOT EXISTS market_candles (
    id BIGSERIAL PRIMARY KEY,
    provider VARCHAR(32) NOT NULL,
    instrument VARCHAR(32) NOT NULL,
    interval VARCHAR(16) NOT NULL,
    start_time BIGINT NOT NULL,       -- Microseconds UTC
    end_time BIGINT NOT NULL,         -- Microseconds UTC
    open NUMERIC(20, 8) NOT NULL,
    high NUMERIC(20, 8) NOT NULL,
    low NUMERIC(20, 8) NOT NULL,
    close NUMERIC(20, 8) NOT NULL,
    volume NUMERIC(24, 8) NOT NULL,
    quote_volume NUMERIC(24, 8) NOT NULL,
    trade_count INTEGER NOT NULL,
    is_closed BOOLEAN NOT NULL DEFAULT TRUE,
    event_time BIGINT NOT NULL,
    receive_time BIGINT NOT NULL,
    process_time BIGINT NOT NULL,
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
    ingestion_latency_us INTEGER,
    normalization_latency_us INTEGER,
    total_latency_us INTEGER,
    recorded_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_latency_time 
ON pipeline_latency_log (recorded_at ASC);
```

---

## 7. MockMarketDataProvider Specification

The `MockMarketDataProvider` must run completely offline without external networks or exchange credentials:

1. **Deterministic Random Walk (Geometric Brownian Motion)**:
   $$S_{t+\Delta t} = S_t \exp\left( \left(\mu - \frac{\sigma^2}{2}\right)\Delta t + \sigma \sqrt{\Delta t} Z \right)$$
   Where $Z \sim \mathcal{N}(0, 1)$ generated via an explicit Linear Congruential Generator (LCG) or Mersenne Twister with fixed `random_seed`.
2. **Deterministic Trade Stream**:
   - Poisson arrival process for simulated trade timestamps.
   - Generates realistic trade sizes, price rounding to tick size (`0.01`), and aggressor flags.
3. **Reproducibility Guarantee**:
   - Re-running the generator with `seed = 42` for 100,000 steps must produce the exact identical event byte stream and hash every single time.

---

## 8. Test Strategy for Phase 1

| Test Suite | Purpose | Assertions |
|---|---|---|
| **Event Serialization & Validation** | Test schema parsing & serialization | - Valid events pass validation<br>- Malformed events (missing timestamp, negative price) throw structured errors |
| **Timestamp Vector Tracking** | Verify latency chronology | - Assert `event_time <= receive_time <= process_time`<br>- Accurately computes $\Delta_{\text{ingest}}$ and $\Delta_{\text{norm}}$ |
| **Mock Provider Invariance** | Test deterministic generator | - Two instances with `seed=1337` output identical trade sequences<br>- Different seeds produce distinct sequences |
| **Historical CSV Parser** | Test offline file ingestion | - Correctly parses headers, ISO timestamps, decimal precision<br>- Rejects corrupt row lines cleanly without crash |
| **Storage Idempotency** | Test database resilience | - Inserting the same `event_id` twice does not create duplicate rows or crash the writer (upsert / ignore on conflict) |
| **Non-blocking Buffer Benchmark** | Test hot-path isolation | - State update loop emits 10,000 events to memory buffer in $< 50\text{ms}$ while DB writer flushes in background |

---

## 9. Development Commands & Workflow

To be executed during Phase 1:

```bash
# 1. Initialize root workspace and dependencies
npm init -y
npm install -D typescript @types/node ts-node vitest eslint prettier

# 2. Compile TypeScript project
npm run build

# 3. Execute Phase 1 unit and integration tests
npm test

# 4. Run migration verification (PostgreSQL or in-memory fallback)
npm run db:migrate

# 5. Execute Mock Provider benchmark
npm run benchmark:mock
```

---

## 10. Phase 1 Exit Criteria Checklist

- [ ] All packages (`event-schema`, `domain`, `logging`, `market-data`, `postgres`) compile without errors under `strict: true`.
- [ ] Canonical event schemas enforce explicit microsecond timestamps (`event_time`, `receive_time`, `process_time`).
- [ ] `MockMarketDataProvider` passes reproducibility tests with 100% deterministic identical outputs on fixed seeds.
- [ ] `HistoricalFileMarketDataProvider` successfully loads and normalizes test CSV files.
- [ ] Database DDL migrations execute cleanly and pass idempotency tests.
- [ ] Storage adapter operates asynchronously without blocking hot-path in-memory events.
- [ ] Local fallback storage adapter (SQLite/in-memory) allows full test suite execution without external PostgreSQL daemon.
- [ ] Zero live exchange dependencies or credentials present in the codebase.
