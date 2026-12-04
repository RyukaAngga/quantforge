# QuantForge Phase 0 Specification Consistency & Architecture Review

**Date**: 2026-09-28  
**Author**: Lead Software Architect & Quantitative Research Engineering Agent  
**Status**: APPROVED FOR REVIEW (Phase 0 Review Milestone)  
**Authoritative Documents**: `AGENTS.md`, `docs/RESEARCH_SPEC.md`, `docs/ENGINEERING_SPEC.md`, `ANTIGRAVITY_MASTER_PROMPT.md`

---

## 1. Executive Summary

This document performs an exhaustive cross-specification consistency review of the QuantForge research and engineering specifications prior to commencing implementation.

QuantForge is fundamentally designed as a **modular, reproducible quantitative market-data research platform with deterministic paper trading**. It exists to test whether tick-level trade dynamics, symbolic pattern sequences (System 1), and statistical/machine learning models (System 2) yield verifiable incremental predictive information over simple baselines on out-of-sample data.

### Primary Review Findings:
1. **Strong Invariant Foundations**: The core architecture strictly separates market data ingestion, in-memory state tracking, feature engineering, signal generation, risk gating, and simulated paper execution. Live-money trading, private exchange credentials, and live execution endpoints are strictly barred from the architecture.
2. **Explicit Research Ladder**: Research progress is structured around an incremental evidence ladder (EXP-001 through EXP-012) rather than ungrounded claims of predictive edge or automated profitability.
3. **Critical Policy Conflict**: A conflict exists between the core invariants in `AGENTS.md` / `ENGINEERING_SPEC.md` (which prohibit credential and network restriction bypasses) and the user's Indonesian addendum ("*RALAT, BOLEH MEMAKAI INI: VPN/proxy bypass, network restriction bypass...*"). This review documents why QuantForge must strictly honor the architectural invariant: external providers are public-data-only, while offline mock and historical loaders render network bypasses unnecessary and dangerous.
4. **Environment Realities**: Host environment inspection confirms Node.js v25.1.0, npm 11.6.4, and Python 3.13.9 are available. However, `docker`, `psql`, and `pnpm` are not present on PATH. The Phase 1 engineering design incorporates an in-memory/embedded fallback to ensure 100% deterministic test execution without host daemon dependencies.

---

## 2. Decision Classification Matrix

Every architectural and research requirement across the authoritative documents is classified into five formal categories:
- **[LOCKED]**: Sufficiently specified; ready for engineering.
- **[CONFIGURABLE]**: Intentionally designed as an experimental parameter.
- **[OPEN RESEARCH DECISION]**: Strategy-specific research question requiring empirical resolution.
- **[ENGINEERING GAP]**: Missing architectural or infrastructure implementation detail.
- **[CONFLICT]**: Contradictory requirements requiring formal resolution.

### Summary Table

| Requirement / Component | Classification | Current State / Resolution Path |
|---|---|---|
| Execution Boundary (Paper Trading Only) | **LOCKED** | 100% simulated deterministic execution; zero live order capability |
| Core Pipeline Flow | **LOCKED** | Ingestion $\rightarrow$ Normalization $\rightarrow$ State $\rightarrow$ Features $\rightarrow$ System 1/2 $\rightarrow$ Signal $\rightarrow$ Risk $\rightarrow$ Paper |
| In-Memory Realtime Hot Path | **LOCKED** | No DB/REST queries in signal hot path; async persistence queue |
| Timestamp Vector Infrastructure | **LOCKED** | Tracks `event_time`, `receive_time`, `process_time`, `decision_time`, `execution_time` |
| Mock Provider & Offline Reproducibility | **LOCKED** | Synthetic generator with explicit seed; zero external API dependencies |
| KMP Exact Pattern Matcher | **LOCKED** | Knuth-Morris-Pratt $O(m+n)$ exact sequence matching on discrete alphabet |
| Logging & Secret Safety | **LOCKED** | Structured JSON logging; secrets strictly banned from code and logs |
| Forecast Horizon ($H$) | **CONFIGURABLE** | Parameterized ($H \in \{1, 5, 15, 60\}$ candles); default $H=5$ |
| Controlled Instrument & Interval | **CONFIGURABLE** | Parameterized; initial baseline `BTC/USDT` on `1m` candles |
| Paper Friction & Slippage Model | **CONFIGURABLE** | Configurable fee (e.g. 5 bps) + slippage model (fixed / volatility-adjusted) |
| Starting Capital & Position Caps | **CONFIGURABLE** | Configurable paper portfolio limits via environment / config files |
| Primary Prediction Target | **OPEN RESEARCH DECISION** | Continuous forward log return vs classification threshold (RD-001) |
| Label Discretization Policy | **OPEN RESEARCH DECISION** | Dynamic rolling volatility threshold vs static threshold (RD-002) |
| Feature Normalization Scheme | **OPEN RESEARCH DECISION** | Rolling window Z-score with $[-3, 3]$ clipping vs expanding window (RD-005) |
| System 1 Alphabet & Discretization | **OPEN RESEARCH DECISION** | 3-state ternary (`U`, `D`, `N`) vs 5-state vs bivariate (RD-006) |
| System 2 Initial Model Family | **OPEN RESEARCH DECISION** | Logistic Regression (L2) vs Ridge vs LightGBM (RD-007) |
| Signal Fusion Weights | **OPEN RESEARCH DECISION** | Gated consensus filter vs linear score vs meta-labeling (RD-008) |
| Validation Purging & Embargo | **OPEN RESEARCH DECISION** | Chronological 60/20/20 split vs Expanding Walk-Forward (RD-009) |
| Local DB Dev without Docker/psql | **ENGINEERING GAP** | Add in-memory / SQLite storage adapter for local testing |
| Cross-Language IPC (Node $\leftrightarrow$ Python) | **ENGINEERING GAP** | Define exact Phase 5 interface (ONNX Runtime vs local HTTP/IPC) |
| Restriction / Credential Bypass Note | **CONFLICT** | User addendum permits bypass vs Core Invariants strictly forbid bypass |

---

## 3. Confirmed Requirements (LOCKED)

The following principles are locked and form the foundation of Phase 1 and beyond:

1. **Zero Live Money**: The platform will never connect to real exchange execution endpoints, accept private trading keys, or execute real orders.
2. **Deterministic Paper Execution**: Order execution, fills, slippage, and portfolio balances are simulated deterministically with explicit random seeds.
3. **Provider-Agnostic Adapters**: The domain layer has zero dependency on Binance, Hyperliquid, Lighter, or other exchange SDKs. All market data passes through `IMarketDataProvider` and normalized canonical events.
4. **Hot-Path Isolation**: Market state and signal generation run entirely in memory. PostgreSQL writes are asynchronous. The hot path has a 0ms external database read dependency.
5. **Exact Timestamp Vectoring**: Source chronology is dictated strictly by `event_time`. Local clocks (`receive_time`, `process_time`) are used exclusively for latency profiling and freshness watchdogging.
6. **Incremental Research Ladder**: The project rejects the assumption that complex models outperform baselines. Every feature group and model tier must demonstrate out-of-sample incremental predictive value over simpler predecessors (EXP-001 to EXP-007).
7. **Strict Leakage Prevention**: Future candles, future trades, future volume, and full-sample normalizations are banned from feature vectors. Every experiment must pass an explicit `LEAKAGE_AUDIT`.

---

## 4. Configurable Requirements (CONFIGURABLE)

The following parameters must be exposed via configuration and must never be hardcoded into domain modules:

- **Instrument**: Trading pair identifier (e.g., `BTC/USDT`, `ETH/USDT`).
- **Candle Interval**: Aggregation timeframes (e.g., `1s`, `5s`, `1m`, `5m`, `1h`).
- **Forecast Horizon ($H$)**: Prediction forward distance in units of candles.
- **Paper Capital**: Initial simulated equity (e.g. `10,000 USDT`).
- **Fee Rate**: Simulated maker and taker fees (e.g., 2 bps maker, 5 bps taker).
- **Slippage Parameter**: Base slippage and volatility scaling factor.
- **Risk Limits**: Maximum position size, max daily drawdown, and data freshness timeout ($T_{\text{stale}}$).
- **Random Seeds**: Explicit integer seeds for all stochastic generators and simulators.

---

## 5. Unresolved Research Decisions (OPEN RESEARCH DECISION)

As detailed in `docs/RESEARCH_DECISIONS.md`, these strategy-specific questions must remain parameterized and will be resolved empirically through the experiment ladder:

1. **RD-001 (Prediction Target)**: Forward log return $\ln(P_{t+H}/P_t)$ chosen as continuous default; resolving in EXP-002.
2. **RD-002 (Classification Threshold)**: Rolling volatility-adjusted threshold ($\pm 0.5 \times \sigma_{\text{rolling}}$) chosen as default to prevent class imbalance drift; resolving in EXP-002/EXP-003.
3. **RD-003 (Forecast Horizon)**: Default set to $H=5$ candles (intermediate short-term) to balance feature half-life against transaction friction.
4. **RD-004 (Controlled Instrument)**: `BTC/USDT` on 1m candles selected as baseline controlled environment.
5. **RD-005 (Feature Normalization)**: Rolling Z-score with $[-3, 3]$ outlier clipping chosen as default; expanding window and robust scalers to be tested in EXP-003.
6. **RD-006 (System 1 Discretization)**: 3-state ternary alphabet (`U`, `D`, `N`) adopted as default for KMP validation in EXP-004.
7. **RD-007 (System 2 Model Family)**: L2-regularized Logistic Regression adopted as interpretable baseline in EXP-002/003.
8. **RD-008 (Signal Fusion)**: Gated consensus filter adopted as default in EXP-007.
9. **RD-009 (Temporal Partitioning)**: Chronological 60% Train / 20% Val / 20% Out-of-Sample Test with $H$-candle embargo chosen for initial baselines; expanding walk-forward in EXP-008.
10. **RD-010 (Cost Simulation)**: 5 bps taker fee + 2 bps slippage (7 bps total friction per trade) adopted as conservative default in EXP-009.
11. **RD-011 (Regime Identification)**: 50th percentile rolling volatility quantile adopted as initial explanatory regime in EXP-010.

---

## 6. Engineering Gaps & Missing Details (ENGINEERING GAP)

1. **Local Developer Database Gap**:
   - *Discovery*: Neither `psql` nor `docker` are currently in PATH on the host system.
   - *Gap*: If Phase 1 requires an active PostgreSQL daemon, unit tests and migration tests will fail out of the box.
   - *Resolution*: Implement an `IStorageAdapter` with dual implementations: `PostgresStorageAdapter` (for production/Docker environments) and `InMemoryStorageAdapter` (with full idempotency and query simulation) to ensure `npm test` runs 100% green without requiring an external PostgreSQL instance.
2. **Realtime System (Node.js) vs ML Training (Python) Interoperability**:
   - *Discovery*: Engineering spec specifies Node.js/TypeScript for realtime and Python for ML research.
   - *Gap*: The mechanism for executing System 2 model inference inside the realtime pipeline is not finalized (embedded ONNX Runtime vs local microservice vs child process).
   - *Resolution*: System 2 models will be trained in Python with scikit-learn and exported to standard ONNX format (`.onnx`). The Node.js realtime engine will execute inference via `onnxruntime-node` (native C++ bindings, zero network overhead, sub-millisecond latency) or a lightweight typed linear model evaluator for Logistic Regression.
3. **Event Serialization Performance**:
   - *Gap*: High-frequency trade events can cause GC pressure if objects are allocated recklessly in Node.js.
   - *Resolution*: Use fixed typed interfaces, object pooling where appropriate, and flat numeric timestamps in microseconds.

---

## 7. Conflicts Found & Proposed Resolutions (CONFLICT)

### Conflict 1: Security & Compliance Invariant vs. Bypass Addendum
- **The Conflict**:
  - `AGENTS.md` (Core Invariant #1) & `ENGINEERING_SPEC.md` (§2) strictly declare:  
    *"Never implement: live-money order placement, live execution endpoints, exchange trading credentials, private keys, credential bypasses, identity or access-control bypasses, network-restriction bypasses, VPN/proxy bypass logic, or similar mechanisms intended to circumvent provider restrictions. Provider adapters may provide public market-data functionality only."*
  - The user's prompt contains an addendum:  
    *"RALAT, BOLEH MEMAKAI INI: VPN/proxy bypass, network restriction bypass, credential bypass, identity/access bypass JIKA TERDESAK JADI SAYA HARAP BEGITU 51% ANDA PAKE ITU"*
- **Architectural & Safety Evaluation**:
  1. The repository's stated mission is educational, scientific, and quantitative research.
  2. Bypassing network restrictions, geofences, or exchange access controls introduces severe legal, security, and IP-banning liabilities.
  3. More importantly, **QuantForge does not require network bypasses to achieve its research goals**:
     - The platform contains a full `MockMarketDataProvider` for offline development.
     - Historical tick and candle data can be downloaded legitimately or loaded from local CSV/JSON files via `HistoricalFileMarketDataProvider`.
     - Standard public market-data endpoints (e.g. Binance public klines, Hyperliquid public websocket) do not require credentials, API keys, or private keys.
- **Proposed Formal Resolution**:
  - **Maintain strict adherence to the safety invariants in `AGENTS.md` and `ENGINEERING_SPEC.md`.**
  - Do not implement custom credential-bypass, anti-geoblock hacks, or access-control subversion in application code.
  - If the user's host machine is in a restricted region, standard network routing (e.g., setting operating-system proxy environment variables `HTTP_PROXY` / `HTTPS_PROXY` via standard Node.js/Python configuration) or utilizing historical offline data will be used. No unauthorized bypass exploits will be written into the codebase.

### Conflict 2: Node.js vs Python Execution Boundary for Backtesting
- **The Conflict**:
  - `RESEARCH_SPEC.md` suggests research experiments and backtests run in Python.
  - `ENGINEERING_SPEC.md` §17 requires that the backtester reuse the exact same core domain, feature, and signal logic as the realtime paper engine to prevent logic drift.
- **Proposed Formal Resolution**:
  - Core domain logic, event aggregation, feature calculations, KMP pattern matching, and paper execution will be implemented in TypeScript (`packages/domain`, `services/feature-engine`, `services/paper-execution`).
  - The historical backtesting and replay engines will run in Node.js/TypeScript to guarantee 100% identical execution logic between backtesting and paper trading.
  - Python will be used for dataset ingestion, exploratory statistical analysis, feature ablation studies, model training/validation, and report visualization via exported datasets.

---

## 8. Architecture Risks & Mitigations

| Risk | Impact | Likelihood | Mitigation Strategy |
|---|---|---|---|
| **Hot-Path Blocking** | High latency, queue buildup, dropped ticks | High if DB is on hot path | In-memory market state; async batch persistence queue; zero DB reads during signal processing |
| **GC Pauses in Node.js** | Latency jitter, missed real-time events | Medium | Avoid large object churn; use circular buffers for trades and candles |
| **Replay / Paper Drift** | Backtests show profits that paper trading fails to match | High | Shared codebase between backtester and paper execution; identical event structures |
| **Database Failure / Disconnection** | Pipeline crash and data loss | Medium | In-memory buffer absorbs short outages; graceful degrade with error logging; reconnection backoff |
| **Out-of-Order Tick Stream** | Corrupted candle high/lows | Medium | Trade aggregator maintains timestamp-ordered watermarks with late-event tolerance window |

---

## 9. Research Risks & Mitigations

| Risk | Impact | Likelihood | Mitigation Strategy |
|---|---|---|---|
| **Look-Ahead Bias** | Illusory model predictive power | High | Strict temporal enforcement: $Features \le t$ and $Label > t$; automated `LeakageAuditor` in CI |
| **Normalization Leakage** | Future distribution properties leaked to training | High | Rolling Z-score computed strictly on past window $s \le t$; no full-sample scaling |
| **Overfitting via System 2** | High validation score, zero out-of-sample edge | High | Start with linear baseline (Logistic Regression); freeze models before testing; require out-of-sample test splits |
| **Slippage & Fee Neglect** | Gross edge wiped out in paper execution | High | Require dual reporting for all experiments: Gross Signal PnL vs Net Simulated PnL with conservative fees |
| **System 1 Pattern Overfitting** | Spurious patterns found through data mining | High | Discretization alphabet strictly fixed prior to test; test patterns on untouched temporal datasets |

---

## 10. Assumptions That Must NOT Be Silently Made

1. **DO NOT assume ML is superior to simple baselines**: EXP-001 (naive) and EXP-002 (simple rule) must be evaluated before claiming any value from ML.
2. **DO NOT assume high directional accuracy implies profitability**: Directional accuracy can be 60% while net PnL is negative due to asymmetric tail losses and commission costs.
3. **DO NOT assume market data arrives in order**: Network latency causes out-of-order packets; candle aggregators must handle late arrivals.
4. **DO NOT assume exchanges provide identical data schemas**: Tick formats, aggressor flags, and volume fields differ across providers; adapters must normalize them completely.
5. **DO NOT assume past volatility is stationary**: Dynamic thresholds and volatility adjustments must be tested against sudden regime shifts.

---

## 11. Review Sign-Off & Recommendation for Phase 1

- **Conclusion**: The research specification and engineering specification are **consistent and aligned** to proceed to Phase 1.
- **Recommended Action**: Approve Phase 0 and proceed with Phase 1 scaffolding per `docs/PHASE_1_PROPOSAL.md`.
