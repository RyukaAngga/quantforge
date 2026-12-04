# Project Agent Rules

This repository is a quantitative market-data research and deterministic paper-trading platform for educational and research purposes.

## Authoritative documents

Before making architecture or strategy-specific changes, read:

- `docs/RESEARCH_SPEC.md`
- `docs/ENGINEERING_SPEC.md`

These documents define the intended research methodology and engineering architecture.

## Core invariants

1. Do not implement live-money trading, live order placement, exchange trading credentials, private keys, credential bypasses, or restriction bypasses.
2. Execution remains deterministic paper execution only.
3. Do not silently invent unresolved research decisions. Record unresolved items and propose testable alternatives.
4. Keep provider-specific logic behind adapters/interfaces.
5. Do not put REST/database calls in the realtime signal hot path.
6. Prevent look-ahead bias, future leakage, timestamp leakage, and train/test contamination.
7. Prefer small, typed, testable modules over large files.
8. Do not create placeholder modules that claim to be implemented.
9. Do not add dependencies without explaining why they are needed.
10. Every implementation phase must compile, pass relevant tests, preserve existing interfaces unless explicitly approved, and document known limitations.

## Development behavior

Work incrementally. Inspect the current workspace before changing it. Reuse existing code when it satisfies the specification. Keep research logic separate from execution logic. Treat backtest, replay, and paper-trading results as experiments, not proof of future performance.

## QuantForge Project Identity

QuantForge is a quantitative market-data research and deterministic paper-execution laboratory for educational and research purposes only.

It is NOT a live trading bot, guaranteed-profit system, exchange-order router, wallet manager, or private-key system.

The primary research question is whether a statistical edge exists and remains reproducible under leakage-free validation and realistic paper execution.

## Local-First & Offline-Capable Architecture (Permanent Principles)

The following five architectural principles are permanent across all current and future QuantForge phases:

1. **Local-first:** All core application logic and computation run on the local machine.
2. **Local AI/ML:** System 1 and System 2 operate purely locally without third-party AI APIs.
3. **Offline-capable:** Training, inference, backtesting, and paper execution using local data must run without internet access. Offline capability MUST be verified by automated acceptance tests (not merely claimed in documentation).
4. **External data is optional:** Internet connectivity is only ever required optionally when fetching fresh market data from an external market-data provider adapter.
5. **No vendor lock-in:** Zero dependency on OpenRouter, OpenAI API, Gemini API, Claude API, or hosted LLM/ML inference services.

## System Architecture Distinctions

- **System 1** = Deterministic Pattern Engine (U-D-N / KMP) — rule-based candidate generator, no ML.
- **System 2** = Statistical / ML Meta-Label Filter — local Logistic Regression and Ridge Regression models evaluating System 1 candidates.
- **Signal Engine** = constructs typed, immutable `ResearchSignal` records from approved candidates.
- **Paper Execution** = deterministic execution simulation; no real-money execution, no live orders, no exchange routing.

Do not conflate these layers. Do not describe Phase 2 as "signal generation" or Phase 4 as "model training."

## Phase Gate Discipline

Do not begin implementation of any phase until:
1. The implementation plan for that phase has been explicitly marked approved by the user.
2. All contract reconciliation items (`P6-Rn`) for that phase have been audited and resolved.
3. The full regression suite from prior phases still passes untouched (currently 214/214 cumulative across Phases 1–5).

## Deterministic Simulation Invariants

- Never use `Date.now()`, `new Date()`, or wall-clock time in any deterministic simulation path.
- Never silently clamp invalid prices, slippage, or `NaN` values — throw explicit validated errors.
- Periodic return requires exact interval continuity: `t_current - t_previous === interval_us`.
- Phase 6 identifier ordering uses explicit UTF-16 code-unit lexical comparison (`compareIdentifier`), NOT `localeCompare()` (except Phase 2's source-inherited trade tie-break comparator isolated in `Phase2TradeComparator.ts`).
- Annualization factor `K` must be derived from interval and market calendar assumptions. Do not hardcode a single global `K`.
