# QuantForge Baseline Verification Tooling

## Authoritative Verifier

Use the zero-dependency Git-tag-based verifier tracked in this repository:

```bash
node tools/baseline/verify-against-tag.mjs [--tag <tag-name>]
```

- **Default tag:** `phase9.1-accepted` (pinned to commit `348ef9d3ef7f0b6f6f144ab47cd7b0be460211c3`; prior `phase9-accepted` pinned to `749ed33458029b7d03c022132f9e62b0f3df2e6a`, `phase8-accepted` pinned to `3e297a52cfb039660be814c7f45ededae2a569b9`, `phase7.5-accepted` pinned to `e8e65f1d501987c544cd8aae91ad1f28b9153c1e`, `phase7-accepted` pinned to `90916e9d8055c7072b47b90a215e90b029aec11b`, `phase6.5-accepted` pinned to `51eb116b357f0b1ac57f0250d413a44717b95ac1`, `phase6.1-accepted` pinned to `e1f3e342c1a796e80e4d0602282e6535697ac6de`, `phase6-accepted` pinned to `255492763c92ad4a3fa7358d28d3547bf9cd1dee`, `phase5.2b-v2-accepted` pinned to `d11c205330a022f02749613399218af506b1f292`, `phase5.2b-accepted` pinned to `2c1d90b56e51b68385d00c1ae6debb461cd19d53`, `phase5.2a-accepted` pinned to `5406fe17eb1c9ebbb172946cca3494766c1600c7`, `phase4.1-accepted` pinned to `be43d9d6849bec40aaedb6c18340882d5b2999da`, `phase5.1-accepted` pinned to `69adcaf6cb2c3e543d64b76bd855343d79ad7b0b`).
- **What it checks:**
  1. Target Git tag exists and resolves to a commit.
  2. For pinned baseline tags (`phase9.1-accepted`, `phase9-accepted`, `phase8-accepted`, `phase7.5-accepted`, `phase7-accepted`, `phase6.5-accepted`, `phase6.1-accepted`, `phase6-accepted`, `phase5.2b-v2-accepted`, `phase5.2b-accepted`, `phase5.2a-accepted`, `phase4.1-accepted`, `phase5.1-accepted`, `baseline-m1-phase5.0`), the resolved commit matches the embedded SHA-1 (detects moved/re-pointed tags such as `git tag -f`).
  3. `git diff --name-status --no-renames <tag-commit> -- <protected roots & files>` is empty.
  4. `git ls-files --others --exclude-standard -- <protected roots & files>` is empty (no untracked files inside protected roots).
- **Line-ending resilience:** Combined with root `.gitattributes` (`* text=auto eol=lf`), verification compares normalized Git tree content across Windows, Linux, and macOS without false positives from `core.autocrlf`.
- **Protected roots (32):** `packages`, `infra`, `services/market-data`, `services/market-state`, `services/feature-engine`, `services/pattern-engine`, `services/statistical-engine`, `services/signal-engine`, `services/paper-execution`, `services/strategy-lab`, `services/context-intelligence`, `services/live-market-adapter`, `services/context-fusion`, `services/context-replay`, `tests/phase1`, `tests/phase2`, `tests/phase3`, `tests/phase4`, `tests/phase4_1`, `tests/phase5`, `tests/phase5_2a`, `tests/phase5_2b`, `tests/phase6`, `tests/phase6_1`, `tests/phase6_5`, `tests/phase7`, `tests/phase7_5`, `tests/phase8`, `tests/phase9`, `tests/phase9_1`, `docs`, `.agents` (plus `AGENTS.md`, `package-lock.json`).
- **Scope note:** `tools/` is intentionally **outside** the protected baseline roots.

## Deprecated Legacy Verifier & SHA-256 Manifests

The earlier external scratch verifier (`verify_protected_baseline.mjs`) and raw-byte JSON manifests (`phase1_5_protected_baseline.sha256.json`, `phase1_5_v5.0_baseline.sha256.json`, `phase1_5_1_protected_baseline.sha256.json`) stored outside version control are **DEPRECATED (usang)** and retained solely as historical audit archives:

- They computed SHA-256 over **raw working-tree bytes**, making them sensitive to Windows `core.autocrlf` CRLF/LF checkout differences.
- They lived outside Git version control, requiring manual path updates and manifest regeneration after merges.

All ongoing baseline checks MUST use `tools/baseline/verify-against-tag.mjs`.
