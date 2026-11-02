# A1 execution grant persistence contract (integration pending)

This module is an isolated persistence implementation, not a deployed execution authorization path. Baseline inspected: BioAgent `dcb3d659`, SQLite Prisma 5.22 schema and runtime store. No existing application route, worker, Prisma schema, billing behavior, or production database is changed.

## Trust and content

The Node control plane and its database access are trusted. The existing Node worker can write SQLite approval rows; this design does not claim to survive compromise of that worker. Python/container must not receive approval signing private keys. Signature verification and HTTP authentication adapters remain integration work.

`ReadApprovedManifest` is a trusted control-plane resolver, called inside the transaction after acquiring the AgentRun write lock. It must read authoritative approved plan, budget, input file IDs/sizes/digests, approved output aliases, model/execution policy and pinned image digest. It must bind those records to the actual approved revision. Never construct the resolver from request body content or a cached caller-supplied manifest. The store independently checks manifest shape, run/user/project/revision/inputHash binding and canonical digest. Plan, budget, file ownership and policy derivation remain the resolver's responsibility. Tests use explicit synthetic fixture approval records; they establish no real user approval.

One row is unique by `(runId, revisionId)`. Issuance and first claim also reject any other revision's claimed/unknown grant for the same run under the AgentRun write lock. Changing approval therefore cannot bypass a previous execution whose cleanup is unresolved. Canonical content JSON and its domain-separated digest are immutable through this API. Receipt refreshes and upload transport details do not enter the approved-content manifest. Reissuance rejects changed content; claim and renewal resolve authoritative content again and reject drift.

## State and transaction semantics

SQLite transactions must include the initial `UPDATE AgentRun SET id=id`, authoritative reads, and all grant writes. `prismaGrantDatabase` uses a Prisma interactive transaction and bound SQL parameters. The explicit DDL export is a migration artifact; callers must apply it through a separately reviewed migration, never opportunistically on startup. Generalized SQL engines require their own verified locking/transaction adapter.

Claim requires approved current revision, uncancelled **running** run, current unexpired Node dispatch lease, matching approved content digest, and an issued grant. The external holder `(executionId, instance, startNonce, epoch)` is separate from the Node dispatch lease token. Only a first successful claim returns `action: start`. Exact holder replay returns `reconcile`; another holder is rejected forever for this grant. Renew cannot change holders or reduce the existing lease deadline.

Lost claim response, lease expiry, and post-spawn crash must never cause a new launch. Expired observed claims become `unknown` in a committed transaction. An exact replay still only reconciles the original execution; renewal of an expired claim commits `unknown` without throwing and rolling back that state change. A different holder cannot reclaim even after expiry. Expiry is observed lazily on same-holder claim/renew; no background monitor is included.

Cancellation first serializes with claim and writes authoritative AgentRun cancellation. Before any claim it terminalizes issued grants. After claim it sets `cancelPending` and returns `pendingCleanup: true`, including claimed/unknown grants from older revisions. A stale revision cancellation request is rejected rather than reporting false cleanup completion. A committed claim may still spawn after a later database cancellation: this store does not prevent that external race. Execution gateway/process supervision must enforce cancellation and reconcile or kill the exact process/cgroup with verifiable cleanup evidence.

There is intentionally no post-claim terminal/cleanup-proof API yet. Do not release reservations, settle funds, mark a run cancelled/completed, clear a holder, or claim external cleanup from a database cancellation alone. `pendingCleanup: false` means no external claimed/unknown grant exists in this store, not proof about untracked legacy processes. The production integrator must close all legacy launch paths before treating grants as exhaustive authority.

Stage permits are outside this module and may authorize only isolated upload. They never authorize execution. Each execution start must use a valid execution claim and reconcile ambiguous outcomes rather than retry spawning.

## Time boundary

The clock is trusted server time, never a client-supplied timestamp. Claim/renew/cancel reject nonfinite, fractional, negative, or unsafe integer timestamps; lease durations are 1–300,000 ms and sums must remain safe integers. Renewal uses `max(existing deadline, now + duration)`, which guarantees the stored deadline does not shrink. With unchanged duration, clock rollback itself does not extend that stored deadline; increasing the requested duration can still extend it. Wall-clock rollback can delay recognition of expiry in real elapsed time: the store cannot provide a monotonic-time guarantee across service restarts or an arbitrarily compromised clock. Production must provide a synchronized authoritative clock, fail closed/reconcile on detected clock faults, and use an external execution watchdog; do not infer safe process lifetime from database lease time. Prisma adapter cancellation millisecond storage was verified through Prisma's generated DateTime reader against an owned temporary SQLite database.

## Required integration work

1. Implement and review the trusted same-transaction manifest resolver, including live file ownership/hash, revision-plan-budget binding and immutable policy snapshot handling.
2. Add reviewed Prisma migration/model, deployment compatibility checks, and HTTP authorization/signature boundaries; forbid Python direct database access and private signing key access.
3. Route all dispatch/launch/cancel/renew paths through this contract, enforce single-start reconciliation in the execution gateway, and add external cleanup proof plus terminal transitions and billing coupling.
4. Verify end-to-end races with actual process supervision and transport response loss. This test suite covers persistence only; it does not claim A1 production execution is ready.

## Scoped verification

`tests/a1-execution-grant-store.test.ts` uses disposable on-disk SQLite databases and independent connections. Covers concurrent issue/claim, replay, both cancellation orders, old revisions, unknown cancellation, lost responses, expired claims, wrong holders, approval/content/dispatch checks, clock errors and transaction rollback. With `BIOAGENT_PRISMA_CLIENT_PATH` set to a borrowed generated client, an additional test exercises the real Prisma adapter and DateTime representation. Without that environment variable the Prisma-specific test is explicitly skipped. No shared generated Prisma files are modified. Test fixtures remove only their own generated temporary directory.
