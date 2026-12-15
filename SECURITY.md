# Security Policy

## Supported Versions

Security patches and dependency updates are applied to the active `main` branch and latest accepted baseline tags.

| Version / Branch | Supported |
| :--- | :--- |
| `main` (active development) | Yes |
| Tagged accepted baselines (latest `phase*`) | Security fixes backported via `main` |
| Older snapshots / unofficial forks | No |

## Architectural Security Boundaries

QuantForge is a **local-first, deterministic paper-trading and quantitative research platform**. By strict architectural invariant:

- There is **no live-money execution**, no real broker order routing, no exchange trading credentials, and no wallet or private-key storage anywhere in the codebase.
- All core research, machine learning, NLP context classification, and paper execution run locally without calling external AI/LLM APIs.

Because QuantForge still operates local HTTP/SSE/WebSocket services, SQLite/PostgreSQL persistence, and external public file/feed parsers, security vulnerabilities in those surfaces are treated seriously.

## Scope

### In Scope
- **Local FX Paper Gateway (`apps/fx-gateway`):** HTTP API endpoints, Server-Sent Events (SSE) stream, request validation, payload limits, CORS headers, and `node:sqlite` state persistence.
- **Database & Storage Layer (`infra/postgres`, `services/market-data`):** SQL injection, migration safety, or unsafe deserialization.
- **Ingestion & Parsers (`services/market-data`, `services/live-market-adapter`, `services/context-intelligence`, `tools/research`):** CSV, ZIP archive (zip-slip / zip-bomb / EOCD parsing), JSONL, and RSS/XML parser vulnerabilities or path traversal.
- **Research Integrity & Audit Trail:** Tampering vectors that bypass hold-out lock verification, SHA-256 baseline verification, or deterministic replay integrity.
- **Dashboard Web UI (`apps/dashboard-web`):** Cross-site scripting (XSS) via untrusted market/news feed content or prototype pollution.

### Out of Scope
- Live exchange trading credentials, API keys, or real-money loss (not supported by design).
- Outages, rate limits, or data quality issues on third-party public market feeds (Binance public endpoints, Yahoo Finance, public RSS providers, HistData).
- Unauthenticated access to the local dashboard when the user explicitly opts in to LAN exposure (`--host 0.0.0.0`) on an untrusted network (see Hardening Guidance below).

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

1. **Preferred Channel — GitHub Private Vulnerability Reporting:**  
   Open a private advisory via the repository's **Security -> Advisories -> Report a vulnerability** page on GitHub (`https://github.com/RyukaAngga/quantforge/security/advisories/new`).
2. **Encrypted Disclosure (PGP):**  
   If you require end-to-end encrypted email correspondence before sharing proof-of-concept details, request the maintainer's current PGP public key fingerprint via a minimal GitHub Security Advisory notice first.

Please include in your report:
- Affected component/file path and commit hash.
- Clear reproduction steps or a minimal proof-of-concept (without live or sensitive personal data).
- Assessed impact (e.g., local file read, SQLite corruption, XSS, zip-bomb DoS, audit bypass).

## Response SLA

| Milestone | Target Window |
| :--- | :--- |
| Initial acknowledgement | Within **48 hours** |
| Severity triage & scope confirmation | Within **5 business days** |
| Fix / mitigation release (Critical & High) | Within **14 calendar days** |
| Fix / mitigation release (Medium & Low) | Next scheduled release cycle |

Coordinated public disclosure occurs only after a fix has been merged and verified on `main`.

## Deployment Hardening Guidance

- **Loopback by default:** `apps/fx-gateway` binds strictly to `127.0.0.1:4010` by default. Only override `QF_GATEWAY_HOST=0.0.0.0` inside an isolated container network where host port mapping remains bound to `127.0.0.1`.
- **No-login terminal & LAN access:** QuantForge intentionally omits a login gate for frictionless local research. If you expose `apps/dashboard-web` across local Wi-Fi (`--host 0.0.0.0`) for mobile viewing, **do so only on a trusted private home network** — anyone on the same LAN can view and submit paper orders to your local paper broker.
- **Air-gap mode:** Set `QF_OFFLINE_ONLY=1` and `QF_FEED_MODE=OFFLINE_REPLAY` to disable all outbound network requests from the gateway completely.
