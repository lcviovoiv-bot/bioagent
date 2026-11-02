# Payment recovery baseline evidence — 2026-11-03

- Local commit: `bfa681127fdc82267de4dfcc9046181806be7013`; tree `f3381744699dc70f7f104bcd9cd063e5785100be`.
- Draft PR #442 remote head: `cbc99c508d840ad4496c70beed4608aab3a48ed3`, with the same tree.
- Command: `node --test tests/payment-migration.test.mjs tests/control-order-migration.test.mjs tests/payment-recovery-inbox.test.mjs`.
- Result: 25 passed, 0 failed; Node 24.19.0; temporary local SQLite only.
- Raw local test log: `D:/codex-payment-recovery-tests-20261103.log`, SHA-256 `6f30e681a988056fbfb8d756a9e3f690d162242e7e8078518ec6107cb1c7c1c0`.
- Independent review covered the staged code and identified lease deadline and conflict-evidence defects, both fixed before this commit. Review did not execute tests.
- This does not establish real Prisma, Go or PostgreSQL behavior, service authentication, historical fencing, evidence storage, provider ACK, cross-database atomicity, or production readiness.
