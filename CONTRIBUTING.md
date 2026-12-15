# Contributing to QuantForge

Thank you for considering contributing to **QuantForge**! QuantForge is a local-first quantitative market-data research and deterministic paper-trading laboratory. Because scientific reproducibility and zero look-ahead bias are foundational to this repository, please follow the rules below before opening a pull request.

By participating in this project, you agree to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Core Non-Negotiable Invariants

All contributions must preserve these invariants without exception:

1. **Paper Execution Only:** Never introduce live-money trading, real broker/exchange order placement, exchange trading credentials, wallet logic, or private keys.
2. **Local-First & Offline-Capable:** Core data processing, feature computation, System 1/System 2 analytics, NLP context intelligence, and paper execution must run 100% locally with zero third-party AI/LLM API dependencies and pass air-gap offline tests.
3. **Zero Look-Ahead & Determinism:**
   - Never call `Date.now()`, `new Date()`, or `Math.random()` inside deterministic simulation, feature, indicator, or backtest execution paths.
   - Never silently clamp invalid prices, slippage, or `NaN` values — throw explicit validated errors.
   - All normalizers and indicators must depend strictly on bars $\le t$; fills occur on next-bar open (`open[i+1]`).
4. **Scientific Integrity & Hold-Out Governance:**
   - Never modify locked preregistration documents (`PREREG-001.md`, `PREREG-002.md`, `PREREG-003.md`) or unlock hold-out lock files without an explicit preregistered protocol.
   - Never commit proprietary or third-party raw historical market datasets into Git. External datasets (e.g., Binance public archives, HistData.com, Yahoo Finance) remain subject to their respective provider terms and licenses.
5. **Protected Baseline Integrity:** Do not alter protected baseline roots or files unless explicitly scoped as an approved amendment with full regression tests.

---

## Development Setup

### Prerequisites
- **Node.js 22.12+ or Node.js 24 LTS** (recommended for native `node:sqlite` and `WebSocket` support)
- **npm** and **Git** (or use the included `.devcontainer` / `Dockerfile` for a pinned environment)

### Install & Build
```bash
npm ci
npm run build
npm --prefix apps/dashboard-web ci
```

### Verification Suite (Required Before Every PR)
```bash
# 1. Full TypeScript monorepo + gateway + web build
npm run build
npm --prefix apps/fx-gateway run build
npm --prefix apps/dashboard-web run build

# 2. Complete automated test suite (Vitest)
npm test

# 3. Protected baseline integrity check
node tools/baseline/verify-against-tag.mjs --tag phase5.3-accepted
```

---

## Branch Naming & Commit Format

### Branch Names
Use descriptive prefixes:
- `feat/<short-topic>` — New features, indicators, strategies, or UI capabilities
- `fix/<short-topic>` — Bug fixes and audit remediations
- `research/<study-id>` — Preregistration artifacts and offline research tooling
- `docs/<short-topic>` — Documentation, specifications, and guides
- `chore/<short-topic>` — CI/CD, Docker, and repository maintenance

### Conventional Commits
Write clear, atomic commit messages following Conventional Commits:
- `feat(strategy-lab): add keltner breakout filter`
- `fix(fx-gateway): validate negative swap rates`
- `test(prereg-003): verify DST-free EST conversion at year boundary`
- `docs(readme): clarify live proxy symbol mappings`
- `chore(ci): add Node 24 build and test workflow`

---

## Pull Request Process

1. Write failing (**RED**) unit/regression tests first for any bug fix or new analytical behavior.
2. Ensure all existing tests pass untouched (`0` failed, `0` skipped) and new code is strictly typed (`tsc -b` clean).
3. Do not add new runtime dependencies without clearly explaining why standard library or existing workspace packages are insufficient.
4. Fill out the repository's [Pull Request Template](.github/PULL_REQUEST_TEMPLATE.md) completely, including exact test commands and outputs.
5. Never claim live profitability or extrapolate backtest metrics as proof of future financial performance.

---

## Reporting Bugs & Security Issues

- For regular bugs or feature discussions, open a GitHub Issue with reproduction steps and your Node.js version.
- For **security vulnerabilities**, follow [SECURITY.md](SECURITY.md) instead of opening a public issue.
