# Payment wiring independent review and verification

Base: d31ee50035045ade730af6c396f15a6c2adfd097
Reviewed tree: c871f5af5823fe3ca83dbdc83bfb0fd1e938a4e9
Local commit: dcf47312725049717f01233c1467f3bd14ad707d

The independent design review required durable subject/ledger binding, immutable snapshots, strict signature/state/merchant/amount/transaction checks, a shared provider claim for the new order tables, exact Go receipt matching, and no authority fallback on flag changes. It identified that old writers and historical transactions are not globally fenced; this candidate cannot enable live payments.

The final independent code review identified and confirmed fixes for the old /api/wallet forwarding path and the direct v2 credit transport bypass: both are now guarded before any Go call. It found no additional confirmed P1/P2 in the reviewed snapshot, but did not run tests or establish production readiness. It specifically retained the need for real Prisma/Go/PostgreSQL concurrency, failure recovery, merchant testing, old-writer fencing, historical reconciliation, and an authenticated recovery worker.

Verification by the implementation agent: 69 scoped offline tests passed on Node 24.22.1, using temporary SQLite fixtures, synthetic Next/Prisma adapters and stub Go transport. These include positive and negative signature/amount/merchant cases, same-key and cross-order claims, injected local rollback and recovery. Twenty changed TypeScript files passed syntax parsing, not TypeScript type-checking. Full historical payment integration tests and real Go/Prisma/PostgreSQL were not run. No Tianhe job was submitted for this patch, so there is no new HPC allocation to report. See D:/codex-payment-wiring-offline-20261102.log.

The live payment gate is a code-level false constant. Deploying this candidate would block live order creation and credit; /api/wallet POST returns 410. The current main tree does not contain the Go #411 implementation; the strict v2 client is present but needs #411 and independently authorized isolated integration. No production database migration, Prisma generation, real payment or deployment occurred.
