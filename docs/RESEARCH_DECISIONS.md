# Quantitative Research Decision Register

This register documents all strategy-specific and methodology decisions identified in `docs/RESEARCH_SPEC.md` and `docs/ENGINEERING_SPEC.md`.

Per project governance rules:
- **No unresolved research decision may be silently hardcoded.**
- Every decision must provide testable options, trade-offs, a reversible default (only to unblock foundational engineering), and the experiment ID designated to resolve it.

---

## Decision Matrix Summary

| Decision ID | Area | Topic | Governance Status | Baseline Default / Direction | Resolving Experiment |
|---|---|---|---|---|---|
| **RD-001** | Target | Primary Prediction Target Definition | **LOCKED** | Continuous forward log return: $y_t = \ln(P_{t+H} / P_t)$ | EXP-002, EXP-003 |
| **RD-002** | Target | Classification Discretization Policy & Threshold | **BASELINE DEFAULT** | Dynamic threshold: $\pm (k \times \sigma_{\text{roll}, t-1})$ ($k=0.5$) | EXP-002, EXP-003 |
| **RD-003** | Horizon | Primary Forecast Horizon ($H$) | **CONFIGURABLE** | Baseline $H = 5$ candles (sweep: $1, 5, 15, 60$) | EXP-001 through EXP-006 |
| **RD-004** | Instrument | Initial Controlled Instrument & Timeframe | **LOCKED** | `BTC/USDT` on 1-minute (`1m`) candle interval | EXP-001 |
| **RD-005** | Features | Feature Normalization & Clipping Protocol | **BASELINE DEFAULT** | Rolling Z-score ($W=1440$) computed on $s \le t-1$ with $[-3, 3]$ clipping | EXP-003 |
| **RD-006** | System 1 | Discretization & Alphabet Size for KMP Matcher | **BASELINE DEFAULT** | 3-state ternary alphabet (`U`, `D`, `N`) using $\sigma_{\text{roll}, t-1}$ | EXP-004, EXP-005 |
| **RD-007** | System 2 | Initial Model Family & Hyperparameters | **BASELINE DEFAULT** | L2-regularized Logistic Regression / Ridge Regression (scikit-learn) | EXP-002, EXP-003 |
| **RD-008** | Fusion | Signal Engine Fusion Architecture (Meta-Labeling) | **LOCKED** | Gated Filter / Meta-Labeling ($P(\text{profit} = 1 \mid \mathbf{X}_t, C_t) > \theta$) | EXP-007 |
| **RD-009** | Validation | Temporal Partitioning & Purged Walk-Forward | **LOCKED** | Purged & Embargoed Walk-Forward (Purge: $H$ bars, Embargo: $E$ bars) | EXP-008 |
| **RD-010** | Execution | Paper Execution Matching & Latency Model | **LOCKED** | Next-Tick Fill + Slippage ($\frac{1}{2}\text{Spread} + \beta \sigma_{t-1}$) + Fee (5 bps) | EXP-009 |
| **RD-011** | Regime | Market Regime Classification Framework | **OPEN RESEARCH QUESTION** | Rolling Realized Volatility Quantile (50th percentile) as explanatory variable | EXP-010 |

---

## Detailed Decision Records

### RD-001: Primary Prediction Target & Multi-Method Labeling Study

- **Question**: What exact mathematical quantity should the statistical/ML models predict, and how should labels be structured?
- **Governance Status**: **LOCKED**
- **Why it matters**: 
  Predicting raw prices induces non-stationarity. Predicting arbitrary classes without volatility adjustment causes label drift across market regimes.
- **Resolution**:
  1. **Primary Regression Target**: Continuous Forward Log Return $y_t = \ln(P_{t+H} / P_t)$ across parameterized horizon $H$.
  2. **Secondary Classification Target**: Volatility-relative discretization into `UP`, `DOWN`, `NEUTRAL` via rolling volatility threshold $\pm (k \times \sigma_{\text{roll}, t-1})$ where $s \le t-1$.
  3. **Comparative Research Branch**: Triple-Barrier Labeling (profit-taking, stop-loss, and horizon expiration) evaluated as a comparative study to incorporate path dependency without imposing it as an untested default.
- **Resolving Experiment**: EXP-002, EXP-003, and comparative sub-study.

---

### RD-002: Classification Discretization Policy & Threshold

- **Question**: How should continuous forward returns be mapped into discrete classes (`UP`, `DOWN`, `NEUTRAL`) for classification models?
- **Governance Status**: **BASELINE DEFAULT**
- **Resolution**: Dynamic rolling-volatility threshold: $\tau_t = k \cdot \sigma_{\text{roll}, t-1, W}$ computed strictly on past window $s \le t-1$ with default $k=0.5$.

---

### RD-003: Primary Forecast Horizon ($H$)

- **Question**: What forecast horizon $H$ provides the highest signal-to-noise ratio?
- **Governance Status**: **CONFIGURABLE**
- **Resolution**: Baseline $H = 5$ candles (1m bars), with multi-horizon sweep $H \in \{1, 5, 15, 60\}$ evaluated across isolated experiment runs.

---

### RD-004: Initial Controlled Instrument & Timeframe

- **Question**: Which single crypto asset and candle timeframe should serve as the primary controlled testbed?
- **Governance Status**: **LOCKED**
- **Resolution**: `BTC/USDT` on 1-minute (`1m`) interval.

---

### RD-005: Feature Normalization & Clipping Protocol

- **Question**: How should raw numeric features be normalized without lookahead bias?
- **Governance Status**: **BASELINE DEFAULT**
- **Resolution**: Rolling window Z-score ($W=1440$ bars) with strict $[-3.0, +3.0]$ outlier clipping, calculated exclusively on past window $s \le t-1$.

---

### RD-006: System 1 Discretization & Alphabet Size for KMP Matcher

- **Question**: How should feature dynamics be mapped into a discrete alphabet for exact KMP sequence matching?
- **Governance Status**: **BASELINE DEFAULT**
- **Resolution**: 3-state ternary alphabet (`U`, `D`, `N`) based on return thresholding relative to past rolling volatility $\sigma_{\text{roll}, t-1, W}$.

---

### RD-007: System 2 Initial Model Family & Hyperparameters

- **Question**: What specific ML model family should form the initial System 2 implementation?
- **Governance Status**: **BASELINE DEFAULT**
- **Resolution**: L2-regularized Logistic Regression (classification) and Ridge Regression (continuous returns) with deterministic seeds.

---

### RD-008: Signal Engine Fusion Architecture (Meta-Labeling / Gating)

- **Question**: How should System 1 pattern outputs and System 2 ML predictions be synthesized into a trading Signal?
- **Governance Status**: **LOCKED**
- **Why it matters**:
  Unweighted linear combinations create arbitrary parameter tuning.
- **Resolution**: **Gated Filter / Meta-Labeling Architecture**. System 1 detects structural candidate patterns / market conditions, while System 2 acts as a probability scoring filter evaluating whether $P(\text{profit} \mid \text{Pattern}_t, \mathbf{X}_t) > \theta_{\text{confidence}}$.
- **Resolving Experiment**: EXP-007.

---

### RD-009: Validation Protocol & Purged Walk-Forward Splitting

- **Question**: What temporal partitioning and purging parameters should be applied during out-of-sample evaluation?
- **Governance Status**: **LOCKED**
- **Why it matters**:
  Overlapping multi-period forward returns create autocorrelation leakage across train/validation boundaries.
- **Resolution**: **Purged & Embargoed Walk-Forward Validation**. Each chronological fold applies:
  - Strict time ordering.
  - Purging: $H$ candles preceding test splits are purged to eliminate label overlap.
  - Embargo: An embargo window of $E$ bars immediately following training folds to eliminate autoregressive feature leakage.
- **Resolving Experiment**: EXP-008.

---

### RD-010: Paper Execution Matching & Latency Simulation Model

- **Question**: How should simulated fills, slippage, and delay be modeled?
- **Governance Status**: **LOCKED**
- **Resolution**: **Next-Tick Conservative Execution Model**.
  - Market orders are filled at the next tick following `decision_time` + simulated latency buffer $\Delta t_{\text{sim}}$, with slippage = $\frac{1}{2}\text{Spread} + \beta \sigma_{\text{roll}, t-1}$.
  - Limit orders require price to strictly cross the limit level (price touch alone does not trigger fill) to avoid over-optimistic fill bias.
  - Base fee: 5 bps taker fee.
- **Resolving Experiment**: EXP-009.

---

### RD-011: Market Regime Classification Framework

- **Question**: How should market regimes be identified and operationalized?
- **Governance Status**: **OPEN RESEARCH QUESTION**
- **Why it matters**:
  Many short-term patterns only perform in specific regimes (e.g., mean-reverting patterns fail in strong momentum trends).
- **Options**:
  1. *Option A (Heuristic Rule-Based)*: ADX / Moving Average slope for Trend vs Range; rolling ATR percentile for High vs Low Volatility.
  2. *Option B (Hidden Markov Model - HMM)*: 2-state or 3-state Gaussian HMM fitted on log returns and rolling volatility.
  3. *Option C (Rolling Volatility Quantile)*: 50th percentile of 30-day realized volatility separating High Vol from Low Vol.
- **Recommended Default**: **Option C** (Rolling Realized Volatility Quantile) as the simplest testable explanatory variable.
- **Resolving Experiment**: EXP-010 (Regime Analysis).
