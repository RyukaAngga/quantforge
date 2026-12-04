Build a modular quantitative market-data research and deterministic paper-trading platform for educational and research purposes.

The project must be designed as a production-quality research codebase, but it must NEVER place real-money orders or connect to live order-execution endpoints.

All execution must use a deterministic paper-execution engine.

## 1. Core Objectives

The system must:

1. Ingest historical OHLCV market data through a public market-data adapter.
2. Ingest realtime trade events through a WebSocket-compatible market-data adapter.
3. Normalize all market events into a common internal event schema.
4. Maintain an in-memory realtime market state.
5. Aggregate trade events into candles.
6. Build a feature-engineering pipeline from OHLCV and trade-level data.
7. Implement a lightweight System 1 symbolic pattern-recognition engine.
8. Implement a pluggable System 2 ML inference engine.
9. Combine System 1 and System 2 outputs through a signal engine.
10. Validate every signal through a risk-engine layer.
11. Execute signals only through a deterministic paper-execution engine.
12. Store raw data, normalized events, features, signals, predictions, paper orders, positions, PnL, and system metrics in PostgreSQL.
13. Provide a dashboard showing market state, features, pattern detections, model predictions, paper positions, PnL, and latency metrics.
14. Provide deterministic backtesting using historical datasets.
15. Provide a historical replay mode that feeds historical events through the same realtime processing pipeline.
16. Provide a MockMarketDataProvider so the complete system can run without any external exchange connection.

---

# 2. Safety and Execution Boundary

The following rules are mandatory:

- Never implement live-money order placement.
- Never connect to live order-execution endpoints.
- Never store exchange private keys.
- Never request or require exchange trading credentials.
- Never implement credential bypasses or exchange restriction bypasses.
- All order execution must remain inside the paper-execution subsystem.
- Provider adapters must expose market-data functionality only.
- Future live-execution functionality must not be implemented.
- The architecture may contain an abstract execution interface, but only a PaperExecutionAdapter may be implemented.

---

# 3. Architecture

Use a modular monorepo architecture.

Recommended high-level structure:

apps/
api/
realtime/
dashboard/

packages/
domain/
event-schema/
config/
logging/

services/
market-data/
market-state/
feature-engine/
pattern-engine/
signal-engine/
risk-engine/
paper-execution/

ml/
training/
inference/

backtesting/
simulator/
replay/

infra/
postgres/
redis/
docker/

tests/

docs/

The architecture must use clear interfaces between modules.

Do not tightly couple domain logic to Binance, Hyperliquid, Lighter, or any other provider.

---

# 4. Technology Stack

Realtime services and APIs:

- TypeScript
- Node.js
- WebSocket-compatible libraries
- Fastify or another lightweight HTTP framework

Machine learning and research:

- Python
- pandas or Polars
- NumPy
- scikit-learn initially
- PyTorch may be introduced later if justified

Database:

- PostgreSQL

Optional infrastructure:

- Redis for ephemeral state and event coordination
- Docker for reproducible development environments

Frontend:

- React
- TypeScript
- Tailwind CSS

Use strong typing throughout the TypeScript codebase.

---

# 5. Provider Adapter Architecture

External providers must be accessed exclusively through interfaces.

Example conceptual interfaces:

MarketDataProvider
HistoricalMarketDataProvider
RealtimeMarketDataProvider

The rest of the system must not depend directly on provider-specific SDKs.

Provider-specific logic must remain inside adapter implementations.

The initial implementation should prioritize:

1. MockMarketDataProvider
2. Public historical market-data adapter
3. WebSocket-compatible realtime market-data adapter

The system must remain fully functional with only MockMarketDataProvider enabled.

---

# 6. Event-Driven Architecture

Core modules should communicate through typed domain events.

Example event flow:

TradeReceived
↓
MarketStateUpdated
↓
CandleUpdated
↓
FeaturesUpdated
↓
PatternDetected
↓
ModelPredictionGenerated
↓
SignalGenerated
↓
RiskValidated
↓
PaperOrderSubmitted
↓
PaperFillGenerated
↓
PositionUpdated

Do not introduce unnecessary direct dependencies between unrelated modules.

Use typed events rather than provider-specific objects.

---

# 7. Canonical Market Event Schema

All external market data must be normalized into a common internal schema.

Every market event must contain:

- event_id
- provider
- instrument
- event_type
- event_time
- receive_time
- process_time

Trade events should additionally support:

- trade_id
- price
- quantity
- side/aggressor information where available

Candle events should support:

- open
- high
- low
- close
- volume
- start_time
- end_time
- interval

Do not assume that every provider supplies identical fields.

Provider-specific information may be retained inside a typed metadata field.

---

# 8. Timestamp and Clock Rules

Explicitly track:

event_time
receive_time
process_time
decision_time
execution_time

Rules:

- event_time represents the source market event timestamp.
- receive_time represents local receipt time.
- process_time represents processing completion time.
- decision_time represents signal-decision completion time.
- execution_time represents paper-execution completion time.

Never replace exchange/source event time with local time when determining market chronology.

The system must expose latency measurements derived from these timestamps.

---

# 9. Realtime Market State

Maintain a deterministic in-memory `MarketState` container (`services/market-state`).

Phase 2 Market State contains raw market state exclusively:

- latest trade (`CanonicalTradeEvent`)
- current forming candle (`FormingCandle` per timeframe)
- recent trades circular buffer (`CircularBuffer<CanonicalTradeEvent>`, $N = 1,000$)
- completed candles circular buffer (`CircularBuffer<CanonicalCandleEvent>`, $M = 2,000$, satisfying Phase 3 RD-005 requirement $M \ge 1440$)
- accumulated base volume & quote volume (scale-aware BigInt decimal arithmetic)
- total trade count
- stream event-time gap status (`has_data_gap`)
- last processed event timestamp (`lastEventTimeUs`)
- watermark boundary ($W_{\text{watermark}} = 5\text{s}$)
- bounded LRU deduplication filter (50,000 event IDs per instrument)
- immutable state snapshot (`MarketStateSnapshot`)

Note: Rolling volatility, rolling returns, Z-score normalization, and feature state belong strictly to downstream Phase 3 (`services/feature-engine`) and must NOT be introduced into the Phase 2 raw market-state container.

The realtime signal path must not depend on database reads.

PostgreSQL writes must not block the realtime signal hot path.

---

# 10. Trade Aggregation

Realtime trade events must be aggregated into configurable candle intervals.

Example:

trades
↓
trade aggregator
↓
1s / 5s / 1m candles
↓
feature engine

Aggregation must be deterministic.

Handle:

- out-of-order events
- duplicate events
- missing events
- stale data
- reconnect events

Generated candle timestamps must follow the frozen contract:

| Field | Value | Rationale |
| :--- | :--- | :--- |
| `event_time` | `bucket.end_time` | Canonical market chronology: the moment the candle period closes |
| `receive_time` | `max(max_constituent_receive_time, bucket.end_time)` | Required to satisfy Phase 1 schema invariant $t_{\text{event}} \le t_{\text{receive}}$: constituent trades may have been received before the bucket's end time |
| `process_time` | `receive_time + 1µs` | Deterministic, wall-clock-free processing timestamp |

The Phase 1 schema invariant `event_time <= receive_time <= process_time` must hold unconditionally for all generated candles. No call to `Date.now()` or wall-clock primitives is permitted in domain candle generation.

---

# 11. Feature Engineering & Dataset Pipeline

Build a modular feature-engineering pipeline (`services/feature-engine`).

### Input Contract
- Consumes **FINALIZED / CLOSED CANDLES ONLY** (`is_closed === true`) from Phase 2 `MarketState`.
- Never consumes forming, partial, or future candles.
- Preserves Phase 2 timestamp lineage (`event_time = candle.end_time`, `receive_time`, `process_time`).
- Feature timestamp: `timestamp_us = finalized_candle.event_time` (no `Date.now()` or wall-clock dependencies).
- Decimal/Float boundary: Raw financial values remain exact decimal (`ScaleAwareDecimal`). Conversion to IEEE-754 `float64` (`number`) occurs explicitly at the feature extraction boundary prior to non-linear/statistical operations.
- Closed candle buffer capacity: $M = 2,000$ (satisfying Phase 3 RD-005 requirement $M \ge 1,440$).
- Recent trades buffer capacity: $N = 1,000$.

### Feature Groups & Mathematical Definitions

**OHLCV Group:**
- `log_return`: $r_t = \ln(P_{\text{close}, t} / P_{\text{close}, t-1})$ (requires $t-1$ bar)
- `relative_range`: $R_t = (P_{\text{high}, t} - P_{\text{low}, t}) / P_{\text{close}, t}$
- `relative_body`: $B_t = (P_{\text{close}, t} - P_{\text{open}, t}) / P_{\text{close}, t}$
- `relative_upper_wick`: $W_{\text{upper}, t} = (P_{\text{high}, t} - \max(P_{\text{open}, t}, P_{\text{close}, t})) / P_{\text{close}, t}$
- `relative_lower_wick`: $W_{\text{lower}, t} = (\min(P_{\text{open}, t}, P_{\text{close}, t}) - P_{\text{low}, t}) / P_{\text{close}, t}$
- `volume_ratio`: $V_{\text{ratio}, t} = V_t / \left(\frac{1}{K} \sum_{i=1}^K V_{t-i}\right)$ ($K=20$, evaluates to `null` if denominator is zero)
- `rolling_volatility`: $\sigma_{t, K} = \sqrt{\frac{1}{K-1} \sum_{i=0}^{K-1} (r_{t-i} - \bar{r}_{t, K})^2}$ ($K=20$, sample standard deviation)
- `momentum`: $M_{t, K} = (P_{\text{close}, t} - P_{\text{close}, t-K}) / P_{\text{close}, t-K}$ ($K=10$, requires $t-K$ bar)

**Trade-Level Group:**

> **Data source for $V_{\text{buy}}$, $V_{\text{sell}}$, $N_{\text{trades}}$:** `CanonicalCandleEvent` contains only `volume` (= $V_{\text{base}}$) and `quote_volume`. Phase 3 derives buy/sell volumes from the `recent_trades` circular buffer. Trades with `side = 'UNKNOWN'` contribute to $V_{\text{base}}$ only, so the invariant is $V_{\text{buy}} + V_{\text{sell}} \le V_{\text{base}}$ (strict inequality). After float64 conversion, consistency check uses tolerance $\delta = 10^{-9}$ for float64 rounding only.

- `trade_count`: $N_{\text{trades}, t}$ (count of trades in `recent_trades` within candle `[start_time, end_time)`)
- `buy_volume_ratio`: $V_{\text{buy\_ratio}, t} = V_{\text{buy}, t} / V_{\text{base}, t}$ if $V_{\text{base}, t} > 0$ else `null`
- `volume_imbalance`: $I_t = (V_{\text{buy}, t} - V_{\text{sell}, t}) / V_{\text{base}, t} \in [-1.0, +1.0]$ if $V_{\text{base}, t} > 0$ else `null`
- `average_trade_size`: $S_{\text{avg}, t} = V_{\text{base}, t} / N_{\text{trades}, t}$ if $N_{\text{trades}, t} > 0$ else `null`
- `vwap`: $\text{VWAP}_t = V_{\text{quote}, t} / V_{\text{base}, t}$ if $V_{\text{base}, t} > 0$ else `null`
- `vwap_deviation`: $\text{VWAP}_{\text{dev}, t} = (P_{\text{close}, t} - \text{VWAP}_t) / \text{VWAP}_t$ if $\text{VWAP}_t \neq \text{null}$ else `null`
- `volume_consistency`: If $V_{\text{buy}, t}^{f64} + V_{\text{sell}, t}^{f64} > V_{\text{base}, t}^{f64} \cdot (1 + 10^{-9})$, row is marked `exclusion_reason: 'INCONSISTENT_VOLUME'`


### Past-Only Normalization Contract ($W = 1440$)
For feature $x_t$, normalization statistics are computed strictly over historical observations $s \in [t-W, t-1]$:
$$\mu_{t-1} = \frac{1}{W} \sum_{i=1}^W x_{t-i}, \quad \sigma_{t-1} = \sqrt{\frac{1}{W-1} \sum_{i=1}^W (x_{t-i} - \mu_{t-1})^2}$$
$$z_t = \text{clip}\left(\frac{(x_t - \mu_{t-1})}{(\sigma_{t-1} + 10^{-8})}, -3.0, +3.0\right)$$
If history $< W$: `normalized_value = 0.0`, `normalization_status = 'INSUFFICIENT_HISTORY'`.

### Target & Dataset Contract
- **Primary Continuous Target**: $y_{t, H} = \ln(P_{\text{close}, t+H} / P_{\text{close}, t})$ ($H=5$).
- **3-Class Directional Target**: $L_{t, H} \in \{-1, 0, +1\}$ using past-only volatility threshold $k \cdot \sigma^{\text{past}}_{t, K}$ where $\bar{r}^{\text{past}}_{t, K} = \frac{1}{K} \sum_{i=1}^K r_{t-i}$ and $\sigma^{\text{past}}_{t, K} = \sqrt{\frac{1}{K-1} \sum_{i=1}^K (r_{t-i} - \bar{r}^{\text{past}}_{t, K})^2}$ ($K=20, k=0.5$, strictly excluding $r_t$).
- **Interval-Based Purging**: Sample $i$ with target information interval $I_i = [t_i, t_i + H]$ (or $[\text{start\_timestamp}_i, \text{end\_timestamp}_i]$) is marked `exclusion_reason: 'PURGED'` if $I_i \cap I_{\text{eval}} \neq \emptyset$. (The index formula $t_i \in [T_{\text{eval\_start}} - H + 1, T_{\text{eval\_start}}]$ is an explanatory special case for regularly spaced bars; timestamp/interval overlap is authoritative).
- **Embargo Window**: Observations $T+1 \dots T+E$ ($E=H$) following training split $T$ are marked `exclusion_reason: 'EMBARGOED'`. Evaluation split starts strictly at $T+E+1$.
- **Dataset Row Eligibility**: A row is eligible for model consumption (`is_ml_ready === true`) iff `exclusion_reason === null`.
- **Deterministic Dataset Identity**: SHA-256 hash of source version, feature set version, and configuration parameters (operational `created_at_us` excluded from content identity).

---

# 12. System 1 Pattern Engine

Implement a lightweight symbolic pattern-recognition engine.

Pipeline:

numeric features
↓
normalization
↓
discretization
↓
symbolic representation
↓
symbolic sequence
↓
pattern matching

The first implementation must include configurable symbolic states and sequence rules.

Implement Knuth-Morris-Pratt (KMP) for exact symbolic sequence matching.

Example conceptual representation:

UP → UP → DOWN → DOWN → UP

The pattern engine must:

- remain independent of execution
- return a structured PatternDetection object
- include pattern identifier
- include match position
- include match score where applicable
- include detection timestamp
- include pattern-engine version

Do not allow the pattern engine to submit orders.

---

# 13. System 2 ML Engine

Create a pluggable ML inference interface.

The initial implementation may use a small tabular classification model trained from engineered features.

The model must output:

- prediction
- confidence
- model_version
- inference_time
- input_timestamp

The ML model must never directly execute trades.

Architecture:

features
↓
ML inference
↓
Prediction
↓
Signal Engine

Model loading and inference must be separated from training.

---

# 14. Signal Engine

The Signal Engine combines:

- System 1 pattern output
- System 2 ML prediction
- current market state
- configured thresholds

It produces a structured Signal object.

A Signal must not automatically become an order.

Signal flow:

Pattern Detection
\+
ML Prediction
\+
Market State
↓
Signal Engine
↓
Signal
↓
Risk Engine

---

# 15. Risk Engine

Every signal must pass through the Risk Engine.

The Risk Engine must evaluate:

- market-data freshness
- stale-data conditions
- maximum position limits
- maximum simulated exposure
- cooldown rules
- maximum simulated daily loss
- signal validity
- confidence thresholds
- configurable risk parameters

The Risk Engine may reject a signal.

The Risk Engine must never submit orders directly.

---

# 16. Paper Execution Engine

Only the PaperExecutionEngine may create simulated orders.

It must implement the **Next-Tick Conservative Execution Model**:

- **Order Submission**: Triggered after `decision_time` and `RiskEngine` validation.
- **Latency Buffer**: Simulated fill time $t_{\text{sim\_exec}} = t_{\text{decision}} + \Delta t_{\text{sim\_latency}}$.
- **Next-Tick Market Fill**: Market orders fill on the first tick $k$ where $t_{\text{tick}, k} \ge t_{\text{sim\_exec}}$, at effective price:
  $$P_{\text{fill}} = P_{\text{market}, k} \pm \left( \frac{1}{2}\text{Spread}_k + \beta \cdot \sigma_{\text{roll}, k} \cdot P_{\text{market}, k} \right)$$
- **Strict Limit Crossing**: Limit orders require the market price to strictly cross the limit level (touching the price level is insufficient) to prevent over-optimistic fill bias.
- **Transaction Costs**: Explicitly applied on every fill ($\text{Fee} = P_{\text{fill}} \cdot Q \cdot c_{\text{taker}}$, default $c_{\text{taker}} = 0.0005$).
- **Position & PnL Accounting**: Double-entry balance updates tracking realized PnL, unrealized PnL, and simulated margin exposure.

Execution must be 100% deterministic. All stochastic simulation parameters (e.g. latency jitter) require an explicit integer random seed.

---

# 17. Backtesting

Implement a deterministic historical simulator.

The simulator must strictly enforce:

1. **Temporal Partitions**: Training Period, Validation Period, Test Period.
2. **Purging & Embargoing**: Purge $H$ bars preceding evaluation boundaries and apply an embargo of $E$ bars to eliminate label and autoregressive feature leakage.
3. **Crypto Annualization Conventions**: Crypto markets operate 24/7/365. Annualization factors for Sharpe/Sortino ratios must use:
   - 1-minute interval: $K = 365 \times 24 \times 60 = 525{,}600$
   - 5-minute interval: $K = 365 \times 24 \times 12 = 105{,}120$
   - 1-hour interval: $K = 365 \times 24 = 8{,}760$
   - Daily interval: $K = 365$ (never 252 equity trading days)
4. **Logic Parity**: Backtesting strategies reuse the identical domain, feature, and signal modules as the realtime paper engine. Do not create a separate divergent strategy implementation solely for backtesting.

---

# 18. Historical Replay Mode

Implement a replay engine:

Historical Dataset
↓
Event Scheduler
↓
Normalized Market Events
↓
Realtime Pipeline

Replay mode must allow historical events to be processed in chronological order as though they were arriving in realtime.

Replay speed should be configurable.

Example:

1x
10x
100x
maximum speed

Replay mode must preserve event chronology and timestamp semantics.

---

# 19. Idempotency

Every normalized market event must have a deterministic event identifier.

Downstream components must safely handle duplicate events.

WebSocket reconnects must not corrupt:

- market state
- candles
- features
- signals
- paper positions

---

# 20. Realtime Reliability

Implement:

- WebSocket reconnect
- exponential backoff
- stale-data detection
- heartbeat handling
- connection state tracking
- duplicate event handling
- malformed-event handling
- graceful shutdown

Market-data freshness must be treated as a Risk Engine condition.

---

# 21. Latency Architecture

The realtime hot path must never perform REST requests.

The hot path must use in-memory state.

Recommended path:

WebSocket
↓
Parser
↓
Normalizer
↓
Market State
↓
Feature Engine
↓
System 1 / System 2
↓
Signal Engine
↓
Risk Engine
↓
Paper Execution

Persistence should operate asynchronously where possible.

Measure separately:

- ingestion latency
- normalization latency
- feature latency
- pattern latency
- model inference latency
- decision latency
- risk latency
- paper-execution latency
- total pipeline latency

Do not report a single "latency" number without exposing its components.

---

# 22. Persistence

PostgreSQL should store:

- raw market events
- normalized market events
- candles
- features
- pattern detections
- model predictions
- signals
- risk decisions
- paper orders
- fills
- positions
- PnL snapshots
- latency metrics
- system health metrics

Use migrations.

Do not allow database schema creation to be scattered throughout application code.

---

# 23. Database Principles

Use:

- primary keys
- foreign keys where appropriate
- timestamps
- indexes for time-series queries
- indexes for instrument + timestamp queries
- schema versioning/migrations

Avoid storing large opaque JSON blobs when strongly typed relational fields are more appropriate.

JSON/JSONB may be used for provider-specific metadata or extensible model information.

---

# 24. Logging and Observability

Use structured JSON logging.

Every important event should include:

- timestamp
- event_id
- correlation_id
- component
- event_type
- instrument
- latency fields where applicable
- error information where applicable

Never log secrets.

Never log private credentials.

---

# 25. Configuration

All environment-specific configuration must use environment variables or configuration files that contain no secrets.

Examples:

DATABASE_URL
REDIS_URL
LOG_LEVEL
MARKET_DATA_PROVIDER
SYMBOL
CANDLE_INTERVAL
PAPER_STARTING_CAPITAL
SLIPPAGE_MODEL
TRANSACTION_COST_MODEL

Provide `.env.example`.

Never commit real `.env` files or secrets.

---

# 26. Testing

Every core module requires unit tests.

At minimum:

- event normalization
- candle aggregation
- feature calculations
- symbolic discretization
- KMP pattern matching
- signal generation
- risk validation
- paper order execution
- position accounting
- PnL calculation
- latency calculations

Integration tests must cover:

MockMarketDataProvider
↓
Normalizer
↓
Market State
↓
Feature Engine
↓
System 1
↓
System 2
↓
Signal Engine
↓
Risk Engine
↓
Paper Execution

The complete pipeline must run without external exchange connectivity.

---

# 27. Deterministic Testing

Tests must be deterministic.

Use fixed:

- timestamps
- market events
- model versions
- random seeds
- execution assumptions

A test should produce the same result across repeated executions.

---

# 28. Dashboard

The dashboard should expose:

Market State
Features
Pattern Detections
ML Predictions
Signals
Risk Decisions
Paper Orders
Positions
Realized PnL
Unrealized PnL
Latency Metrics
Connection Health
Data Freshness

The dashboard is for observability and research.

It must not contain live order-execution functionality.

---

# 29. Development Method

Do NOT generate the entire application at once.

Work incrementally.

Before writing implementation code, produce:

1. Architecture document
2. Directory tree
3. Database schema
4. TypeScript interfaces
5. Event schemas
6. Module dependency graph
7. Development milestones
8. Test strategy

After producing the specification, STOP and wait for confirmation.

Do not implement Phase 1 in the same response as the specification.

After approval, implement Phase 1 only.

Each phase must:

- compile
- pass tests
- include documentation
- avoid unrelated refactoring
- preserve existing interfaces unless explicitly approved
- provide a short implementation summary
- identify known limitations

Do not generate placeholder modules that pretend to be implemented.

Prefer small, testable modules over large files.

Do not add unnecessary dependencies.

Before introducing a new dependency, explain why it is needed.

The system must remain runnable with MockMarketDataProvider throughout development.