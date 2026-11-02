# Callback and recovery integration evidence — 2026-11-03

- Base local commit `fe5625db10d255e5e254b8a4e0f74ef35f225fa1`; PR #442
  remote head `3db6d70f25e91c94a9d07d1c70beb288d2a57337`, both tree
  `e1066d961dadb8f252174952827aba00a0512ef3`.
- Node 24.19.0: all 101 payment/control-order/control-subject `.cjs` and `.mjs`
  tests passed using temporary local SQLite and synthetic keys. The exact test
  selection is files matching `^(payment|control-order|control-subject)` and
  extensions `.cjs` or `.mjs` under `tests/`.
- Raw local log `D:/codex-payment-integrated-tests-20261103.log`, SHA-256
  `e4b2c985f2b4452355e5478d047835c25d65aaf636c8b223ac374f301d8e7490`.
- Tests execute an actual callback handler with real RSA/AES test signatures,
  encrypted SQLite evidence and an injected Prisma database identity. The
  scheduler test uses a synthetic loopback HTTP listener. Receipt transport and
  Prisma client are test doubles; this is not a real Go/PostgreSQL integration.
- One existing offline cross-module test initially failed because it expected a
  live callback to credit and ACK. It now directly tests the same signature and
  control runtime/store/client path; a separate test covers the new live route
  quarantine and 503 behavior.
- Independent review checked callback, schema and service authentication. It
  found a replay-amplification issue when unsigned headers changed; deduplication
  now uses the canonical verified business tuple. Review also reproduced service
  token exposure through Node's environment proxy; the scheduler now uses an
  explicit direct loopback HTTP agent. Both fixes have regression coverage.
  The reviewer did not run this complete suite.
- No provider, production payment, production database migration, deployment,
  real Prisma client, or real Go/PostgreSQL chain was executed. Production
  build, shared persistent volume semantics, key management, historical
  reconciliation, cross-writer fencing and alerting still require verification.
