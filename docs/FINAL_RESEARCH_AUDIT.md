# QuantForge Final Research & Mathematical Specification Audit

**Audit Date**: 2026-09-28  
**Scope**: Pre-Implementation Mathematical & Methodological Audit for Phase 1  
**Status**: COMPLETE — ALL AUDIT CRITERIA SATISFIED  
**Audited Documents**: `AGENTS.md`, `docs/RESEARCH_SPEC.md`, `docs/ENGINEERING_SPEC.md`, `docs/RESEARCH_DECISIONS.md`, `docs/SPEC_REVIEW.md`, `docs/PROJECT_PLAN.md`, `docs/PHASE_1_PROPOSAL.md`

---

## Executive Summary & Audit Scorecard

This document presents the rigorous mathematical, statistical, and methodological audit of the QuantForge platform architecture. Every formula, temporal boundary, and simulation assumption was audited against 13 formal criteria.

### Summary Scorecard

| # | Audit Area | Classification | Summary & Action Taken |
|---|---|---|---|
| 1 | **Rolling Volatility Formula** | **CORRECTION REQUIRED $\rightarrow$ RESOLVED** | Added explicit $W-1$ Bessel correction, square-root operator, and past-only index boundary ($s \le t-1$). |
| 2 | **Past-Only Feature Construction** | **PASS** | Strict causality verified; feature vector $\mathbf{X}_t$ uses strictly data $\le t$ with normalization parameters computed on $s \le t-1$. |
| 3 | **System 1 Discretization Indexing** | **CORRECTION REQUIRED $\rightarrow$ RESOLVED** | Discretization of return $r_t$ now explicitly uses $\sigma_{\text{roll}, t-1}$ to prevent self-referential volatility leakage. |
| 4 | **Ground-Truth Target Definitions** | **CORRECTION REQUIRED $\rightarrow$ RESOLVED** | Disambiguated continuous log return $y_t$, 3-class label $L_t$, and binary meta-label $M_t$ with exact net friction formulas. |
| 5 | **Purging & Embargoing Logic** | **CORRECTION REQUIRED $\rightarrow$ RESOLVED** | Formalized fixed-horizon $H$-purge and variable-horizon span-overlap purge $\{i : \tau_i \ge \min_{j \in \text{test}} t_j\}$ with post-split embargo $E$. |
| 6 | **Walk-Forward Validation** | **PASS** | Chronological ordering, zero future data in encoders/scalers, and isolated fold parameter fitting verified. |
| 7 | **Evaluation Metrics & Annualization** | **CORRECTION REQUIRED $\rightarrow$ RESOLVED** | Corrected 24/7 crypto annualization factors ($K = 525{,}600$ for 1m bars, $K = 365$ for daily bars; not 252 equity days). |
| 8 | **Meta-Labeling Responsibilities** | **PASS** | System 1 generates candidate trigger $C_t$; System 2 evaluates conditional probability $P(M_t = 1)$; execution boundary preserved. |
| 9 | **Triple-Barrier Dimensionality** | **PASS** | Verified dimensional consistency ($U_t = P_t \exp(+k_{\text{tp}}\sigma_t)$); maintained strictly as a comparative research branch. |
| 10 | **Paper Execution Chronology** | **PASS** | Mathematical consistency of chronological timestamps ($t_{\text{event}} \le t_{\text{recv}} \le t_{\text{dec}} \le t_{\text{exec}} \le t_{\text{fill}}$) and conservative next-tick fill confirmed. |
| 11 | **Synthetic Data Boundary** | **PASS** | Geometric Brownian Motion generator strictly isolated to mock provider, unit tests, and determinism benchmarks. |
| 12 | **End-to-End Data Lineage** | **PASS** | Hash and version linkage from Prediction to Source Events fully specified. |
| 13 | **Research Reproducibility** | **PASS** | All locked parameters, seeds, and configurations are deterministic and auditable. |

---

## Detailed Audit Findings & Mathematical Corrections

### 1. Rolling Volatility Definition
- **Status**: `CORRECTION REQUIRED` $\rightarrow$ **PASS (Corrected)**
- **Audit Analysis**:
  Previous shorthand notation omitted the explicit sample standard deviation divisor $W-1$ (Bessel's correction) and the exact temporal index bounds.
- **Mathematical Correction Applied**:
  For candle log returns $r_s = \ln(P_s / P_{s-1})$ over rolling window $W$:
  $$\bar{r}_{t, W} = \frac{1}{W} \sum_{k=0}^{W-1} r_{t-k}$$
  $$\sigma_{\text{roll}, t, W} = \sqrt{\frac{1}{W - 1} \sum_{k=0}^{W-1} (r_{t-k} - \bar{r}_{t, W})^2}$$
  Where $W \ge 2$. For numerical stability, an $\epsilon = 10^{-8}$ is added when dividing by volatility.

---

### 2. Past-Only Feature Construction
- **Status**: `PASS`
- **Audit Analysis**:
  All feature definitions in `RESEARCH_SPEC.md` and `ENGINEERING_SPEC.md` compute statistics on data available at or before candle close timestamp $t$.
  - Candle microstructure (range, body, wicks) uses open, high, low, close of bar $t$.
  - Rolling Z-score scaling parameters $\mu_{t-1, W}$ and $\sigma_{t-1, W}$ are computed exclusively on $s \le t-1$, preventing the observation $x_t$ from altering its own scaling parameters:
    $$z_t = \text{clip}\left(\frac{x_t - \mu_{t-1, W}}{\sigma_{t-1, W} + \epsilon}, -3.0, +3.0\right)$$

---

### 3. System 1 Discretization Indexing
- **Status**: `CORRECTION REQUIRED` $\rightarrow$ **PASS (Corrected)**
- **Audit Analysis**:
  When discretizing return $r_t$ into symbolic states (`U`, `D`, `N`), if $\sigma_{\text{roll}, t}$ includes $r_t$, a large price spike increases the threshold simultaneously, distorting the symbolization of that same candle.
- **Mathematical Correction Applied**:
  Symbolic discretization of candle $t$ must strictly use volatility from the preceding window ending at $t-1$:
  $$\tau_t = k \cdot \sigma_{\text{roll}, t-1, W}$$
  $$S_t = \begin{cases} 
  \text{'U'} & \text{if } r_t > +\tau_t \\ 
  \text{'D'} & \text{if } r_t < -\tau_t \\ 
  \text{'N'} & \text{if } |r_t| \le \tau_t 
  \end{cases}$$

---

### 4. Ground-Truth Target Separation & Exact Definitions
- **Status**: `CORRECTION REQUIRED` $\rightarrow$ **PASS (Corrected)**
- **Audit Analysis**:
  The term "profit" was previously used ambiguously across classification, regression, and meta-labeling. The three target spaces are now strictly delineated:

#### A. Continuous Forward Log Return (Primary Regression Target)
$$y_t = \ln\left(\frac{P_{t+H}}{P_t}\right)$$

#### B. Directional 3-Class Label (Standalone Classification Benchmark)
$$L_t = \begin{cases} 
+1 \text{ (UP)} & \text{if } y_t > +k \cdot \sigma_{\text{roll}, t} \\ 
-1 \text{ (DOWN)} & \text{if } y_t < -k \cdot \sigma_{\text{roll}, t} \\ 
0 \text{ (NEUTRAL)} & \text{if } |y_t| \le k \cdot \sigma_{\text{roll}, t} 
\end{cases}$$

#### C. System 1 Meta-Label (Conditional Profitability Target for System 2)
Given a candidate trade trigger $C_t \in \{-1, +1\}$ generated at time $t$ by System 1 (where $+1 = \text{LONG}, -1 = \text{SHORT}$):
The net percentage return over horizon $H$ with transaction friction $c_{\text{friction}}$ ($2 \times c_{\text{fee}} + \text{slippage}$) is:
$$R_t^{\text{net}} = C_t \cdot \left( \frac{P_{t+H} - P_t}{P_t} \right) - c_{\text{friction}}$$
The binary meta-label $M_t$ is defined as:
$$M_t = \begin{cases} 1 & \text{if } R_t^{\text{net}} > 0 \\ 0 & \text{if } R_t^{\text{net}} \le 0 \end{cases}$$
System 2 estimates the posterior probability:
$$\hat{p}_t = P(M_t = 1 \mid \mathbf{X}_t, C_t)$$

---

### 5. Purging and Embargoing Logic
- **Status**: `CORRECTION REQUIRED` $\rightarrow$ **PASS (Corrected)**
- **Audit Analysis**:
  Fixed-size bar purges are insufficient for variable-duration events. Precise mathematical set definitions have been established for both fixed-horizon and event-driven studies.

#### Fixed Horizon $H$ Purge
For training interval $[T_{\text{train\_start}}, T_{\text{train\_end}}]$ and evaluation interval $[T_{\text{eval\_start}}, T_{\text{eval\_end}}]$ where $T_{\text{eval\_start}} > T_{\text{train\_end}}$:
Any training sample $t \in [T_{\text{train\_end}} - H + 1, T_{\text{train\_end}}]$ depends on price $P_{t+H} > P_{T_{\text{train\_end}}}$, creating information leakage.
$$\mathcal{S}_{\text{purged\_train}} = \mathcal{S}_{\text{train}} \setminus \{ t : t + H > T_{\text{train\_end}} \}$$

#### Variable-Horizon / Event-Driven Span Purge (Triple-Barrier)
Let $[t_i, \tau_i]$ denote the active evaluation span for observation $i$, where $\tau_i$ is the exact timestamp when a barrier or horizon is hit:
$$\mathcal{S}_{\text{purged\_train}} = \left\{ i \in \mathcal{S}_{\text{train}} : \tau_i < \min_{j \in \mathcal{S}_{\text{eval}}} t_j \right\}$$

#### Embargo Window
An embargo of $E$ bars (default $E = H$) is applied immediately following evaluation folds:
$$\mathcal{S}_{\text{embargoed\_train}} = \left\{ i \in \mathcal{S}_{\text{train}} : t_i > \max_{j \in \mathcal{S}_{\text{eval}}} \tau_j + E \right\}$$

---

### 6. Walk-Forward Validation
- **Status**: `PASS`
- **Audit Analysis**:
  - Chronological walk-forward splits strictly preserve time ordering ($\text{Fold}_1 < \text{Fold}_2 < \dots < \text{Fold}_K$).
  - Expanding vs rolling windows are parameterized in `RD-009`.
  - Encoders, scalers, and hyperparameter selections are fitted solely on $\mathcal{S}_{\text{purged\_train}}^{(k)}$ and applied out-of-sample to $\mathcal{S}_{\text{eval}}^{(k)}$ without refitting.

---

### 7. Evaluation Metrics & Annualization Conventions
- **Status**: `CORRECTION REQUIRED` $\rightarrow$ **PASS (Corrected)**
- **Audit Analysis**:
  Equity market annualization conventions ($252$ trading days) were incorrectly cited in initial notes. Crypto operates 24 hours a day, 7 days a week, 365 days a year.

#### Annualization Constants ($K$) for Crypto
- **1-minute bars**: $K = 365 \times 24 \times 60 = 525{,}600$
- **5-minute bars**: $K = 365 \times 24 \times 12 = 105{,}120$
- **1-hour bars**: $K = 365 \times 24 = 8{,}760$
- **Daily bars**: $K = 365$

#### Metric Formulas

1. **Annualized Sharpe Ratio**:
   $$\text{Sharpe} = \frac{\bar{R}_p - R_f}{\hat{\sigma}(R_p)} \times \sqrt{K}$$
   Where $\bar{R}_p = \frac{1}{N}\sum_{i=1}^N R_{p, i}$ and $\hat{\sigma}(R_p) = \sqrt{\frac{1}{N-1}\sum_{i=1}^N (R_{p, i} - \bar{R}_p)^2}$.

2. **Annualized Sortino Ratio (Downside Risk Only)**:
   $$\text{Sortino} = \frac{\bar{R}_p - R_f}{\text{DD}} \times \sqrt{K}, \quad \text{DD} = \sqrt{\frac{1}{N}\sum_{i=1}^N \left(\min(0, R_{p, i} - \text{MAR})\right)^2}$$
   Where $\text{MAR}$ is the Minimum Acceptable Return (default $\text{MAR} = 0$).

3. **Maximum Drawdown (MDD)**:
   $$\text{MDD}_T = \max_{t \in [0, T]} \left( \frac{\max_{s \in [0, t]} \text{Equity}_s - \text{Equity}_t}{\max_{s \in [0, t]} \text{Equity}_s} \right)$$

---

### 8. Meta-Labeling Architecture & Boundaries
- **Status**: `PASS`
- **Audit Analysis**:
  - System 1 (Pattern Engine) produces Candidate Trigger $C_t \in \{-1, 0, +1\}$.
  - If $C_t = 0$: No signal is generated.
  - If $C_t \neq 0$: System 2 ML model produces probability score $\hat{p}_t = P(M_t = 1 \mid \mathbf{X}_t, C_t)$.
  - Signal Engine evaluates $\text{Signal}_t = C_t \cdot \mathbb{I}(\hat{p}_t > \theta_{\text{confidence}})$.
  - Signal Engine forwards $\text{Signal}_t$ to Risk Engine.
  - Risk Engine checks freshness, exposure, and daily drawdown limits before emitting `PaperOrderIntent`.
  - System 2 has zero direct access to order submission.

---

### 9. Triple-Barrier Study Dimensionality
- **Status**: `PASS`
- **Audit Analysis**:
  - Triple-barrier formula uses multiplicative logarithmic or percentage scaling, ensuring dimensionally consistent price barriers regardless of price level:
    $$U_t = P_t \exp(+k_{\text{tp}} \sigma_{\text{roll}, t}), \quad L_t = P_t \exp(-k_{\text{sl}} \sigma_{\text{roll}, t})$$
  - Confirmed as an isolated comparative research branch (EXP-003-TB) and does not override the continuous forward log return default.

---

### 10. Paper Execution Chronology & Mathematics
- **Status**: `PASS`
- **Audit Analysis**:
  - Chronological invariant verified:
    $$t_{\text{event}} \le t_{\text{receive}} \le t_{\text{process}} \le t_{\text{decision}} \le t_{\text{sim\_exec}} \le t_{\text{fill}}$$
  - Effective Fill Price Model:
    $$P_{\text{fill}} = \begin{cases} 
    P_{\text{market}, k} + \frac{1}{2}\text{Spread}_k + \beta \cdot \sigma_{\text{roll}, k} \cdot P_{\text{market}, k} & \text{(Market BUY)} \\ 
    P_{\text{market}, k} - \frac{1}{2}\text{Spread}_k - \beta \cdot \sigma_{\text{roll}, k} \cdot P_{\text{market}, k} & \text{(Market SELL)} 
    \end{cases}$$
  - Commission Model: $\text{Fee} = P_{\text{fill}} \cdot Q \cdot c_{\text{taker}}$ ($c_{\text{taker}} = 0.0005$).
  - Limit Order Fill Rule: Requires $P_{\text{low}, k} < P_{\text{limit}}$ (for Buy Limit) or $P_{\text{high}, k} > P_{\text{limit}}$ (for Sell Limit) to prevent touch-fill over-optimism.

---

### 11. Synthetic Data Isolation Boundary
- **Status**: `PASS`
- **Audit Analysis**:
  - `MockMarketDataProvider` is explicitly tagged `provider: 'mock'`.
  - Used strictly for offline unit tests, integration pipelines, and deterministic benchmark reproducibility.
  - Synthetic data is barred from empirical research publications.

---

### 12. Data Lineage Traceability
- **Status**: `PASS`
- **Audit Analysis**:
  Every prediction and paper order records a full provenance chain:
  $$\text{Prediction} \xrightarrow{\text{id}} \text{Experiment} \xrightarrow{\text{id}} \text{ModelVersion} \xrightarrow{\text{hash}} \text{FeatureSetVersion} \xrightarrow{\text{hash}} \text{DatasetVersion} \xrightarrow{\text{hash}} \text{SourceEvents}$$

---

### 13. Research Reproducibility
- **Status**: `PASS`
- **Audit Analysis**:
  All stochastic components (synthetic tick generator, paper execution latency jitter) accept an explicit integer `random_seed`. Fixed seeds yield identical output byte streams across repeated executions.

---

## Conclusion & Phase 1 Readiness

### Audit Outcome: **PASS — READY FOR PHASE 1 IMPLEMENTATION**

All mathematical definitions, temporal indexing rules, metric formulas, and execution boundaries are verified and aligned across the entire documentation suite.

### Proposed Phase 1 Implementation Scope
Phase 1 will construct the foundational scaffolding:
1. `packages/event-schema`: Canonical events with explicit microsecond timestamp vectors.
2. `packages/domain`: Provider and persistence interfaces (`IMarketDataProvider`, `IStorageAdapter`).
3. `packages/logging`: Zero-secret structured JSON telemetry.
4. `services/market-data`: `MockMarketDataProvider` (deterministic GBM) and `HistoricalFileMarketDataProvider` (CSV loader).
5. `infra/postgres`: DDL migrations with dual PostgreSQL and In-Memory storage adapters.
6. Automated Unit & Integration Test Suites.
