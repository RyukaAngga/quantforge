---
name: quantforge-master-spec
description: >-
  Complete project understanding for QuantForge: what it is, what it is not,
  its scientific philosophy, local-first/offline-capable architecture, research
  pipeline, system architecture, phase boundaries, mathematical foundations,
  and success criteria. Activate whenever working on QuantForge phase planning,
  architecture decisions, contract reconciliation, implementation gates, audit
  work, or when the user asks "what is this project" / "what are we building" /
  "apa yang sedang dibuat" / "apa target proyek ini".
---

# QuantForge Master Project Specification

Read [references/master_spec.md](./references/master_spec.md) for the full verbatim 103-section Master Project Proposal and architectural addendum.

---

## What QuantForge IS

- Quantitative market-data **research and deterministic paper-execution** laboratory
- Systematic discovery, measurement, validation, and reproduction of statistical market edges
- Educational and research purposes only
- Primary research market: BTC/USDT, 1-minute timeframe (24/7/365 crypto)
- Primary objective: discover whether a statistical edge exists and remains reproducible under leakage-free validation and realistic paper execution — not to prove it does

## What QuantForge IS NOT

- NOT a live trading bot
- NOT a guaranteed-profit system
- NOT an exchange-order router
- NOT a wallet manager or private-key system
- NOT a money-management system
- NO exchange API credentials, private keys, or live order routing — ever
- NOT dependent on third-party hosted AI/LLM APIs (OpenRouter, OpenAI, Gemini, Claude)

## Research Philosophy

> "The goal is not to make QuantForge look successful.
>  The goal is to make QuantForge capable of discovering whether success is real."

The primary research question:
> **Does this statistical edge exist, and is it reproducible under leakage-free validation and realistic paper execution?**

---

## Permanent Local-First & Offline-Capable Principles

Ratified as permanent architectural law for QuantForge across all current and future phases:

1. **Local-first:** All core application logic and computation run on the local machine.
2. **Local AI/ML:** System 1 and System 2 run purely locally without third-party AI APIs.
3. **Offline-capable:** Training, inference, backtesting, and paper execution using local data must run without internet access — enforced as a tested automated acceptance criterion, not merely claimed.
4. **External data is optional:** Internet access is only ever needed optionally to fetch fresh market data from an external market-data provider adapter.
5. **No vendor lock-in:** Zero dependency on OpenRouter, OpenAI API, Gemini API, Claude API, or hosted LLM/ML inference services.

---

## Authoritative Phase Architecture

| Phase | Name | Responsibility | Status | Tests |
| :--- | :--- | :--- | :--- | :--- |
| 1 | Market Data Foundation | OHLCV & trade ingestion, normalization, storage, local mock/file providers | APPROVED / CLOSED | 24/24 phase, 24 cumulative |
| 2 | Market State & Realtime Aggregation | Realtime market-state computation, tick aggregation, candle state | APPROVED / CLOSED | 55/55 phase, 79 cumulative |
| 3 | Feature Engineering & Dataset Generation | Past-only feature computation, dataset assembly, purging/embargo splits | APPROVED / CLOSED | 29/29 phase, 108 cumulative |
| 4 | System 1: Deterministic Pattern Engine (U-D-N / KMP) | Deterministic candidate signal generation using symbolic pattern matching | APPROVED / CLOSED | 58/58 phase, 166 cumulative |
| 5 | System 2: Statistical / ML Meta-Label Filter | Local Logistic + Ridge statistical/ML filter evaluating System 1 candidates | APPROVED / CLOSED | 48/48 phase, 214 cumulative |
| 6 | Research Signal & Deterministic Paper Execution Architecture | `ResearchSignal` construction + deterministic paper execution simulation | CONTRACT v2.14 (P6-R1–R68) — STAGE B AWAITING APPROVAL | — |

> Phase 7 and beyond are not yet scoped. Do not introduce Phase 0, rename existing phases, or reinterpret Phase 2/4 responsibilities.

### System Architecture Distinctions (must be preserved)

- **System 1** = Deterministic Pattern Engine — generates raw candidate matches using rule-based symbolic pattern matching (U-D-N sequences, KMP). No ML. No probability. Fully deterministic.
- **System 2** = Statistical / ML Meta-Label Filter — receives System 1 candidates, evaluates `p_meta` (local Logistic Regression) and `predicted_return` (local Ridge Regression with direction-normalized target). Pure statistical filter; no order execution.
- **Signal Engine** (Phase 6 scope) = constructs typed, deeply immutable `ResearchSignal` records from System 1 + System 2 evidence. Binds `signal_id`, `decision_timestamp_us`, `reference_price`, and `FeatureSnapshotIdentity`.
- **Paper Execution Engine** (Phase 6 scope) = receives `ResearchSignal` records and produces `PaperPosition` and `SimulationResult` deterministically with full PnL, MTM equity, and metrics accounting — zero real-money execution.

---

## Execution Invariants (always enforced in deterministic paths)

- Never use `Date.now()`, `new Date()`, or wall-clock time in simulation paths
- Never silently clamp invalid prices, slippage, or `NaN` — throw explicit validated errors
- Execution chronology: $t_{\text{event}} \le t_{\text{receive}} \le t_{\text{process}} \le t_{\text{decision}} \le t_{\text{sim\_exec}} \le t_{\text{fill}} = t_{\text{open}}[j]$
- Periodic return only when `t_current - t_previous === interval_us` and $E_{t-1} > 0$ (gap protection)
- Profit Factor uses NET PnL (after fees) on CLOSED positions only
- Sharpe uses sample std dev ($N-1$ denominator)
- Annualization factor $K$ is derived from `interval_us` and market calendar assumptions, not hardcoded globally (BTC/USDT 1-minute 24/7/365 example: $K = 525{,}600$)
- Cumulative return = $(E_T - E_0) / E_0$ using final candle-close MTM equity; no synthetic liquidation
- Signal manifest canonical ordering: `decision_timestamp_us ASC` → `decision_candle_index ASC` → `compareIdentifier(signal_id) ASC` (UTF-16 code-unit, NOT `localeCompare`)
- Phase 2 trade tie-break comparator (`localeCompare`) is source-inherited and isolated exclusively in `Phase2TradeComparator.ts` without modifying Phase 2 source

---

## Success Criteria (project-level)

A successful QuantForge enables a researcher to:
1. Ingest raw market data from local or external sources reproducibly and verifiably
2. Compute market state and features without look-ahead bias
3. Generate deterministic System 1 candidate signals from symbolic pattern rules
4. Filter candidates locally with a System 2 statistical/ML meta-label model (zero external AI APIs)
5. Construct typed, immutable `ResearchSignal` records with full lineage
6. Execute paper trades deterministically with a complete audit trail
7. Measure whether edges are real, reproducible, and statistically significant
8. Replay any simulation identically given its identity and manifest hashes
9. Detect and reject results that are artifacts of data leakage
10. Execute training, inference, backtesting, and paper execution 100% offline using local data, proven by automated air-gap acceptance tests

---

## Authoritative Documents

- `docs/RESEARCH_SPEC.md` — research methodology specification
- `docs/ENGINEERING_SPEC.md` — engineering architecture specification
- `AGENTS.md` — always-on agent behavioral rules and permanent architectural principles
- Phase 6 contract: conversation artifact `phase_6_implementation_plan.md` (v2.14, P6-R1 through P6-R68)
