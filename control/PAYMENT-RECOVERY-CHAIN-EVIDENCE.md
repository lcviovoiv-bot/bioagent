# Staged recovery chain evidence — 2026-11-03

- Base local commit `bfa681127fdc82267de4dfcc9046181806be7013`; remote PR #442 head `cbc99c508d840ad4496c70beed4608aab3a48ed3`, both tree `f3381744699dc70f7f104bcd9cd063e5785100be`.
- Tested working tree: the code and test changes in this commit, atop that base; documentation records the results afterward.
- `node --test tests/payment-recovery-chain.test.mjs tests/payment-cny-offline.test.cjs tests/payment-recovery-inbox.test.mjs tests/payment-migration.test.mjs tests/control-order-migration.test.mjs`: 43 passed, 0 failed on Node 24.19.0, using temporary SQLite and synthetic RSA keys.
- Raw local output: `D:/codex-payment-recovery-chain-tests-20261103.log`; SHA-256 `31aa13a763c6a5655da1aa38be774e04dee4cfc3ea8c5b6428d56f4aea21e69f`.
- Real WeChat RSA/AES verification and the actual SQL migrations execute locally; Prisma and Go lookups are represented by injected test dependencies. Evidence is a temporary test table, not a production evidence store.
- Independent reviewer found and verified fixes for operation replay, root operation binding, clock sampling after SQLite write-lock acquisition, retry scheduling after lock wait, and exhausted-result replay. Reviewer separately reproduced the lock-expiry case with two SQLite connections. The reviewer did not run this complete suite.
- No live provider, payment, refund, production migration or real Prisma-to-Go-to-PostgreSQL chain was executed. No evidence establishes old-writer fencing or production authorization.
