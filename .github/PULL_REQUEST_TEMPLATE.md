## Summary

<!-- Describe what this PR changes and why. -->

## Type of Change

- [ ] Bug fix (`fix`)
- [ ] New feature (`feat`)
- [ ] Research tooling / preregistration (`research`)
- [ ] Documentation / governance (`docs`)
- [ ] CI / Docker / tooling (`chore`)

## Mandatory QuantForge Invariants Checklist

- [ ] **Paper-Only:** Contains zero live-money execution, real broker order routing, exchange credentials, or private keys.
- [ ] **Local-First & Offline-Capable:** Core logic uses zero third-party AI/LLM APIs and passes air-gap offline tests.
- [ ] **Zero Look-Ahead & Determinism:** No `Date.now()`, `new Date()`, or unseeded `Math.random()` in simulation/indicator/research paths.
- [ ] **Hold-Out & Preregistration Integrity:** No locked preregistration documents or hold-out seal files modified without explicit approval.
- [ ] **Data Licensing:** No third-party raw market datasets committed to Git.

## Verification

<!-- Paste exact commands run and pass summary. -->

- [ ] `npm run build`
- [ ] `npm --prefix apps/fx-gateway run build`
- [ ] `npm --prefix apps/dashboard-web run build`
- [ ] `npm test`
- [ ] `node tools/baseline/verify-against-tag.mjs --tag phase5.3-accepted`
