# QuantForge Engineering & Research Project Plan (Phase 0 – Phase 12)

This plan outlines the staged roadmap from Phase 0 (Research & Architecture Review) through Phase 12 (Realtime Paper Trading & Research Laboratory).

Per repository rules:
- **No live-money trading, live order submission, exchange credentials, or bypass logic will ever be implemented.**
- **Each phase must compile, pass tests, maintain deterministic boundaries, and avoid placeholder implementations.**
- **Strategy-specific logic remains parameterized until resolved by controlled experiments.**

---

## Phase Roadmap Overview

```
Phase 0: Research & Architecture Review (Current)
   ↓
Phase 1: Market Data Foundation & Storage Core
   ↓
Phase 2: In-Memory Market State & Trade Aggregator
   ↓
Phase 3: Modular Feature Engineering Pipeline
   ↓
Phase 4: System 1 Symbolic Pattern Engine (KMP)
   ↓
Phase 5: System 2 ML Research & Pluggable Inference
   ↓
Phase 6: Signal Fusion & Risk Engine Layer
   ↓
Phase 7: Deterministic Paper Execution Engine
   ↓
Phase 8: Deterministic Backtesting & Simulator Engine
   ↓
Phase 9: Historical Replay Mode & Event Scheduler
   ↓
Phase 10: Research Lineage, Experiment Registry & Leakage Auditing
   ↓
Phase 11: Observability, Metrics & Research Dashboard
   ↓
Phase 12: Production-Grade Quantitative Research Laboratory
```

---

## Detailed Milestone Specifications

### Phase 0: Research & Architecture Review (Current Phase)
- **Objective**: Establish complete alignment between research specifications and engineering architecture, inspect the workspace, identify conflicts/gaps, define decision registers, and plan Phase 1.
- **Major Deliverables**:
  - `docs/SPEC_REVIEW.md`: Comprehensive review of locked, configurable, unresolved decisions, gaps, conflicts, and architecture risks.
  - `docs/PROJECT_PLAN.md`: Full milestone map from Phase 0 to Phase 12.
  - `docs/PHASE_1_PROPOSAL.md`: Concrete module boundaries, canonical event schemas, interfaces, database DDL, test strategy, and npm setup.
  - `docs/RESEARCH_DECISIONS.md`: Formal decision register with options, trade-offs, and defaults.
- **Dependencies**: Workspace inspection, existing specifications (`AGENTS.md`, `RESEARCH_SPEC.md`, `ENGINEERING_SPEC.md`).
- **Tests & Verification**: Agent self-review against leakage, circular dependencies, technology compatibility, and safety invariants.
- **Explicit Out-of-Scope Items**: Application code implementation, live exchange API connections, database migrations execution, model training.
- **Exit Criteria**: All 4 documentation deliverables verified; user approval obtained before initiating Phase 1.

---

### Phase 1: Market Data Foundation & Storage Core
- **Objective**: Implement the canonical event model, timestamp infrastructure, market data provider abstractions, MockMarketDataProvider, historical CSV/JSON dataset loader, and PostgreSQL storage migrations.
- **Major Deliverables**:
  - `packages/event-schema`: Canonical schemas for `MarketEvent`, `TradeEvent`, `CandleEvent`, and `SystemMetricEvent` with full timestamp tracing (`event_time`, `receive_time`, `process_time`).
  - `packages/domain`: Provider adapter interfaces (`IMarketDataProvider`, `IHistoricalDataProvider`, `IRealtimeDataProvider`).
  - `services/market-data`: `MockMarketDataProvider` (generates synthetic ticks/candles deterministically with random seed) and `HistoricalFileMarketDataProvider` (loads historical CSV/Parquet/JSON).
  - `infra/postgres`: Database migrations for raw market events, trade events, candle events, and metadata schemas.
  - Storage adapter with asynchronous persistence (non-blocking for hot paths) and dual PostgreSQL / SQLite/in-memory adapter for local environments without Docker/psql.
- **Dependencies**: Node.js v25+, npm, TypeScript 5+, PostgreSQL driver (`pg`).
- **Tests & Verification**:
  - 100% unit test pass on event serialization/deserialization.
  - Idempotency test for duplicate event insertions.
  - Timestamp ordering verification (detecting out-of-order ticks).
  - MockMarketDataProvider deterministic playback test with fixed seed.
- **Explicit Out-of-Scope Items**: Realtime WebSocket exchange connections, live trading, feature calculation, ML models, execution simulator.
- **Exit Criteria**: Code compiles cleanly under TypeScript strict mode; all unit tests pass; `MockMarketDataProvider` can stream 100,000 synthetic events without error; DB migration scripts execute cleanly.

---

### Phase 2: In-Memory Market State & Trade Aggregator
- **Objective**: Build a deterministic, zero-alloc floating-point-free in-memory market state tracker and trade-to-candle aggregator.
- **Major Deliverables**:
  - `services/market-state`: Deterministic `MarketState` container tracking latest trade, current forming candle, circular buffer of recent $N=1,000$ trades, recent $M=2,000$ completed candles (satisfying Phase 3 RD-005 requirement $M \ge 1440$), accumulated volume, accumulated quote volume, trade count, stream gap detection, and immutable `MarketStateSnapshot`.
  - `services/market-state/aggregator`: Deterministic `TradeAggregator` with scale-aware BigInt string arithmetic (zero float rounding), 5-second event-time watermark ($W_{\text{watermark}} = 5\text{s}$), deterministic candle `event_id` generation (`agg_cndl_${provider}_${instrument}_${interval}_${start_time}`), synthetic deterministic `receive_time` ($\max(\max(t_{\text{recv}}), \text{bucket.end\_time})$), and synthetic deterministic `process_time` ($t_{\text{recv}} + 1\,\mu\text{s}$), strictly enforcing Phase 1 schema invariant $t_{\text{event}} \le t_{\text{recv}} \le t_{\text{proc}}$.
  - Out-of-order trade ingestion buffering, 50,000 LRU event-id deduplication per instrument, and post-watermark late-event rejection.
- **Dependencies**: Phase 1 event schemas (`@quantforge/event-schema`), domain types (`@quantforge/domain`), and logging (`@quantforge/logging`).
- **Tests & Verification**:
  - Aggregator test: stream 10,000 simulated trades and verify candle Open/High/Low/Close/Volume/QuoteVolume matches exact scale-aware analytical benchmarks.
  - Out-of-order resilience: feed shuffled trades within 5s watermark; assert aggregator correctly updates candle bounds and rejects post-watermark late trades.
  - Deterministic replay: stream 10,000 mock trades; assert `Restore(Snapshot(S))` yields bit-identical market state byte-for-byte.
- **Explicit Out-of-Scope Items**: Feature engineering (rolling volatility, rolling returns, rolling z-scores), System 1/KMP, System 2/ML, signal engine, risk engine, paper execution, backtest scheduler, live WebSocket connectors, API credentials, live trading, UI/dashboard.
- **Exit Criteria**: In-memory state updates complete cleanly under strict TypeScript; 100% bit-identical snapshot replay verified; aggregator matches OHLCV ground truth across all intervals.

---

### Phase 3: Modular Feature Engineering Pipeline
- **Objective**: Create a modular, timestamped, versioned feature calculation engine that guarantees zero future leakage.
- **Major Deliverables**:
  - `services/feature-engine`: Calculation modules for OHLCV group (log returns, candle range, wicks, volume ratio, rolling volatility, momentum) and Trade group (trade count, buy/sell volume, volume imbalance, average trade size, trade velocity, VWAP).
  - `FeatureVector` schema with `feature_set_version`, `calculation_timestamp`, and source lineage.
  - Rolling Z-score normalizer with past-only statistics ($s \le t-1$) and outlier clipping ($[-3, 3]$).
- **Dependencies**: Phase 2 `MarketState`.
- **Tests & Verification**:
  - Feature calculation unit tests comparing output against pre-computed analytical values.
  - Strict leakage audit test: assert feature values computed at $t$ do not change when subsequent data ($t+1 \dots t+H$) is added.
  - Feature generation benchmark: $< 50\,\mu\text{s}$ computation latency per candle update.
- **Explicit Out-of-Scope Items**: Machine learning model inference, symbolic pattern parsing, signal generation.
- **Exit Criteria**: All feature definitions documented and versioned; leakage tests pass with zero look-ahead bias; feature pipeline operational on mock data.

---

### Phase 4: System 1 Symbolic Pattern Engine (KMP)
- **Objective**: Implement a deterministic, low-compute symbolic sequence discretizer and pattern recognition engine using Knuth-Morris-Pratt (KMP).
- **Major Deliverables**:
  - `services/pattern-engine`: Discretization module converting numeric features into symbolic alphabets (ternary `U`, `D`, `N`).
  - Symbolic sequence buffer maintaining sliding window of historical symbols.
  - KMP Pattern Matcher supporting exact sequence matching against registered pattern templates.
  - `PatternDetection` domain event containing `pattern_id`, `match_position`, `match_score`, `detection_timestamp`, and `pattern_engine_version`.
- **Dependencies**: Phase 3 feature outputs.
- **Tests & Verification**:
  - Unit tests for KMP prefix table ($O(m)$) construction and search ($O(n)$) correctness.
  - Deterministic sequence matching tests: verify known sequence `['U', 'U', 'D', 'D', 'U']` triggers exact detection.
  - Benchmarking: pattern matching takes $< 5\,\mu\text{s}$ per bar.
- **Explicit Out-of-Scope Items**: Order submission, predictive confidence estimation (System 1 merely detects; it does not trade), heuristic fuzzy matching.
- **Exit Criteria**: KMP pattern engine unit tests pass; structured `PatternDetection` emitted deterministically without side-effects.

---

### Phase 5: System 2 ML Research & Pluggable Inference
- **Objective**: Build an isolated, pluggable statistical/ML interface separating model training, validation, frozen export, and realtime inference.
- **Major Deliverables**:
  - `ml/training`: Python-based training pipeline utilizing scikit-learn (Logistic Regression, Ridge Regression) with temporal cross-validation.
  - `ml/inference`: Low-latency inference runner (ONNX Runtime / lightweight native inference) callable from the realtime pipeline.
  - `ModelPrediction` schema: `prediction`, `confidence`, `model_version`, `inference_time`, `input_timestamp`.
  - Label generation utility: forward return computation $\ln(P_{t+H}/P_t)$ with strict temporal boundaries.
- **Dependencies**: Phase 3 feature dataset exports.
- **Tests & Verification**:
  - Model reproducibility test: verify identical weights and metrics when trained with fixed random seed.
  - Parity test: verify Python training predictions match realtime inference runner predictions on identical input vectors ($< 10^{-6}$ tolerance).
  - Inference latency test: $< 2\,\text{ms}$ per prediction.
- **Explicit Out-of-Scope Items**: Deep neural networks, online training during live streaming, direct order submission.
- **Exit Criteria**: Model training and evaluation scripts execute out-of-sample tests; frozen models export to standard serialized format; inference service passes unit tests.

---

### Phase 6: Signal Fusion & Risk Engine Layer
- **Objective**: Synthesize System 1 detections, System 2 predictions, and market state into candidate `Signal` objects, followed by rigorous `RiskEngine` validation.
- **Major Deliverables**:
  - `services/signal-engine`: Configurable fusion logic producing structured `Signal` (`BUY`, `SELL`, `HOLD`, `confidence`, `horizon`, `fusion_rule_version`).
  - `services/risk-engine`: Independent risk validation layer checking:
    - Data freshness watchdog (reject signal if market data is stale $> 5\text{s}$).
    - Maximum position limits and exposure caps.
    - Simulated daily drawdown circuit breaker.
    - Consecutive loss cooldown timer.
    - Minimum confidence filter.
  - `RiskDecision` event (`APPROVED` / `REJECTED`, `rejection_reason`).
- **Dependencies**: Phase 4 Pattern Engine, Phase 5 ML Engine, Phase 2 Market State.
- **Tests & Verification**:
  - Test stale data rejection: inject simulated clock delay; assert risk engine blocks signal.
  - Test drawdown breaker: simulate 3 consecutive max-loss fills; verify subsequent signals are rejected with `DAILY_LOSS_EXCEEDED`.
  - Signal engine determinism: identical inputs produce identical signal outputs.
- **Explicit Out-of-Scope Items**: Live trading, broker API routing, paper order fill simulation (handled in Phase 7).
- **Exit Criteria**: All risk rules individually covered by unit tests; zero signals bypass the risk engine.

---

### Phase 7: Deterministic Paper Execution Engine
- **Objective**: Implement a high-fidelity simulated execution engine modeling order submission, acceptance, fills, slippage, commission, and portfolio accounting.
- **Major Deliverables**:
  - `services/paper-execution`: Deterministic matching engine supporting simulated Market and Limit orders.
  - Cost and slippage models: fixed maker/taker fees, spread crossing penalty, and volatility-dependent slippage.
  - Portfolio & Position Tracker: tracking simulated cash, asset position, average entry price, realized PnL, unrealized PnL, and equity curve.
  - Explicit random seed control for any stochastic execution components.
- **Dependencies**: Phase 6 approved `RiskDecision` events.
- **Tests & Verification**:
  - PnL accounting test: verify exact realized and unrealized PnL formulas across 100 round-trip trades.
  - Slippage and fee test: verify paper fills include exact configured commission (e.g. 5 bps) and slippage.
  - Seed invariance test: run two independent paper sessions with the same seed and input events; verify exact dollar-for-dollar equity curve match.
- **Explicit Out-of-Scope Items**: Live exchange connectivity, live credentials, live capital.
- **Exit Criteria**: Paper engine maintains flawless double-entry balance consistency; position state serializes cleanly to storage; tests pass 100%.

---

### Phase 8: Deterministic Backtesting & Simulator Engine
- **Objective**: Construct a fast historical simulation framework that reuses the identical domain, feature, signal, and risk logic as paper trading.
- **Major Deliverables**:
  - `backtesting/simulator`: Chronological event-driven backtester operating on historical datasets.
  - Temporal partition manager: Train, Validation, and Test split management with configurable embargo and purge windows ($H$).
  - Performance reporting: Gross Return, Net Return, Sharpe Ratio, Sortino Ratio, Maximum Drawdown, Win Rate, Profit Factor, Turnover, Fee Attrition.
- **Dependencies**: Phase 1 data loaders, Phase 3-7 core domain modules.
- **Tests & Verification**:
  - Lookahead audit: verify backtester never accesses bar $t+1$ during bar $t$ evaluation.
  - Logic parity: backtester running over a 1-day historical dataset produces the exact same signals as the paper execution engine running in replay mode.
- **Explicit Out-of-Scope Items**: In-sample curve fitting, hyperparameter optimization grids without validation splits.
- **Exit Criteria**: Backtesting engine runs 1 year of 1m candle data in $< 30\text{s}$; report metrics match analytical verification.

---

### Phase 9: Historical Replay Mode & Event Scheduler
- **Objective**: Create a high-fidelity historical replay harness that schedules and streams recorded market events through the realtime pipeline.
- **Major Deliverables**:
  - `backtesting/replay`: `HistoricalReplayScheduler` capable of pacing historical ticks at $1\times$, $10\times$, $100\times$, or unthrottled maximum speed.
  - Clock abstraction (`VirtualClock` vs `SystemClock`) ensuring the realtime pipeline operates transparently regardless of time source.
  - WebSocket mock transport or in-process EventEmitter feeding identical message schemas.
- **Dependencies**: Phase 1 event schemas, Phase 2-7 realtime pipeline.
- **Tests & Verification**:
  - Timestamp integrity test: verify `event_time` maintains perfect historical sequence while `receive_time` and `process_time` reflect execution timing.
  - Replay determinism: unthrottled replay and $10\times$ paced replay produce identical final portfolio states.
- **Explicit Out-of-Scope Items**: Rewriting historical timestamps.
- **Exit Criteria**: Replay mode successfully drives complete pipeline from trade events to paper positions without modifying production service code.

---

### Phase 10: Research Lineage, Experiment Registry & Leakage Auditing
- **Objective**: Build the rigorous research reproducibility infrastructure: end-to-end data lineage tracking, automated leakage auditing, and experiment registry.
- **Major Deliverables**:
  - `packages/lineage`: Cryptographic hash / version linking tracing `Prediction` $\rightarrow$ `Experiment` $\rightarrow$ `Model` $\rightarrow$ `FeatureSet` $\rightarrow$ `Dataset` $\rightarrow$ `SourceEvent`.
  - Automated `LeakageAuditor`: suite of tests scanning feature correlations, timestamp boundaries, and train/test overlaps. Emits `LEAKAGE_AUDIT = PASS / FAIL`.
  - Experiment Registry: structured catalog tracking `EXP-001` through `EXP-012` with parameters, git commit hash, seeds, and performance metrics.
- **Dependencies**: Phase 1-9 artifacts.
- **Tests & Verification**:
  - Intentionally inject a leaky feature (e.g. forward price return); assert `LeakageAuditor` triggers `LEAKAGE_AUDIT = FAIL`.
  - Lineage lookup test: query a prediction ID; verify full resolution back to raw source dataset version.
- **Explicit Out-of-Scope Items**: Manual undocumented experiment tweaks.
- **Exit Criteria**: Automated leakage auditor integrated into CI/test suite; full lineage chain demonstrated on EXP-001 through EXP-003.

---

### Phase 11: Observability, Metrics & Research Dashboard
- **Objective**: Implement structured JSON telemetry, end-to-end latency profiling, and a web dashboard for research visualization and paper-trading monitoring.
- **Major Deliverables**:
  - `packages/logging`: Structured JSON logger with `correlation_id`, `event_id`, and component tracking. No secrets allowed.
  - Detailed latency profiler decomposing:
    - $\text{Latency}_{\text{ingestion}}$
    - $\text{Latency}_{\text{normalization}}$
    - $\text{Latency}_{\text{feature}}$
    - $\text{Latency}_{\text{pattern}}$
    - $\text{Latency}_{\text{ml}}$
    - $\text{Latency}_{\text{decision}}$
    - $\text{Latency}_{\text{risk}}$
    - $\text{Latency}_{\text{paper}}$
  - `apps/dashboard`: React + TypeScript frontend displaying market state, candles, feature curves, pattern detections, model predictions, active paper positions, PnL, and latency distributions.
- **Dependencies**: Phase 1-7 services, Fastify API layer (`apps/api`).
- **Tests & Verification**:
  - Profiler test: verify sum of latency components equals total pipeline latency within measurement tolerances.
  - Dashboard safety audit: assert zero order-entry UI components exist; dashboard is strictly read-only observability.
- **Explicit Out-of-Scope Items**: Live trading controls, buy/sell buttons, exchange credential forms.
- **Exit Criteria**: Dashboard renders live-updating simulated paper-trading telemetry with $< 100\text{ms}$ UI latency.

---

### Phase 12: Production-Grade Quantitative Research Laboratory
- **Objective**: Execute the structured experiment matrix (EXP-001 to EXP-012), document empirical findings, perform feature ablation, and synthesize research reports.
- **Major Deliverables**:
  - Completion of Research Experiment Ladder:
    - EXP-001: Naive baseline
    - EXP-002: OHLCV rule baseline
    - EXP-003: OHLCV-only ML
    - EXP-004: OHLCV + trade features
    - EXP-005: OHLCV + trade features + System 1
    - EXP-006: OHLCV + trade features + System 2
    - EXP-007: Combined System 1 + System 2
    - EXP-008: Walk-forward validation
    - EXP-009: Cost/slippage sensitivity
    - EXP-010: Regime analysis
    - EXP-011: Historical replay validation
    - EXP-012: Realtime paper-trading validation
  - Research reports generated per standard template in `RESEARCH_SPEC.md` §29.
  - Consolidated Research Synthesis Document detailing empirical findings, limitations, and future research hypotheses.
- **Dependencies**: All prior phases (Phase 0 – Phase 11).
- **Tests & Verification**:
  - Full regression test suite passing across all modules.
  - Reproducibility audit: every experiment report verified by re-running from recorded configuration and seed.
- **Explicit Out-of-Scope Items**: Live capital deployment, commercial marketing claims, unvalidated profitability assertions.
- **Exit Criteria**: Completed experiment matrix with empirical conclusions; all code and documentation archived in clean, reproducible state.
