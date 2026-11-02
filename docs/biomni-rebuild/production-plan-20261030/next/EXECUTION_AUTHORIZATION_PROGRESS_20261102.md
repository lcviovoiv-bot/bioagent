# Execution authorization and validation progress — 2026-11-02

Incremental update; all prior research requirements and unresolved production gates remain in scope. No production switch, GO declaration or live-provider acceptance is implied.

## Published slices

- PR420 c663eb4b8d2eb05f051000fe9273439ba8857c8b: exact-head run 41380523103 passed Linux contracts and Node integration, including full tsc and newly included auth/OTP proxy tests. Real Go/PostgreSQL migration/reset/session revocation remains unaccepted. New exact-source Tianhe staging is being prepared from local immutable Git blobs/publication records; old demo-only snapshots are not substitutes.
- PR424 2e971cdfb256af318b61838c371e4bc5ef8f551b: approved-content binding and persistent SQLite execution grants. 15 tests passed locally without skips, including independent native SQLite connections and a separate actual Prisma adapter/DateTime test. This is not dual-Prisma concurrency evidence. Review found and verified fixes for cross-revision active-holder exclusion and stale-revision cancellation. Strict new-file typecheck passed. Resolver, migration, signatures and external termination were not wired by this slice.
- PR426 d380a16d5e4bf9d7c80b978a153332aeaab54460, stacked on PR424: purpose-bound stage/execute tickets with fixed P256/SHA256/P1363. Six tests and strict typecheck passed; synthetic Node-sign/Python-verify and Python-sign/Node-verify fixtures passed. Only public fixture keys are retained. A ticket never bypasses live approval/revocation or atomic grant claim. Production key custody is not configured.
- PR427 8c67ac91f3b55e665c7c930540719f899899db03, stacked on PR426: same-transaction resolver for locked plan, owned ProjectFiles, approval evidence and model policy. Seven owned-SQLite tests and strict typecheck passed. Independent review fixed omitted sealed sampleCount binding and nonportable local-Git test dependencies. Missing approval-time execution policy/image snapshot refuses issuance. Portable source fixtures preserve exact baseline provenance; they do not prove future production helpers remain unchanged.

## Actual next integration gates

1. Coordinator must freeze execution policy and pinned image at the authenticated approval transaction and persist an immutable snapshot. Current main has no such trusted source. Dispatch-time environment values cannot replace it.
2. Wire stage permission, sealed-receipt matching, online claim/renew/cancel, and same-execution reconciliation. Stage cannot invoke providers or execute code. Expired/unknown grants cannot return to issued. Cancellation after claim stays pending until external stopping/cleanup is verified.
3. A1 owner continues independent watchdog and exact Docker journal identity. A killed supervisor can leave a container alive. Its fixture removal proves container-level cleanup only, not production A1 cleanup. Bind daemon/full ID/image/owner plus executionId/instance/startNonce/epoch; late-create and rollback fencing remain required.
4. Fix cross-language policy/codec alignment before production: TS output aliases allow 180 characters while current Python allows 128 and has additional dot-dot/case rules. Binding shape is not a complete execution policy. Plan/budget sorted JSON digests must not be recomputed with an incompatible Python serializer; preserve/hash/execute the same approved UTF-8 bytes under a reviewed protocol.
5. Run real approved tasks with actual provider usage, artifacts, revocation, cleanup, monitoring and rollback on the user's Windows 378 host. Offline models, signed fixtures and database tests do not close this gate. CNY real payment, refunds and historical ledger semantics also remain open.

## CI queue intervention

Observed 191 queued workflow runs. Removed only 12 superseded pull-request runs after checking the PR was open, its head changed, a current-head run of the same workflow existed, and the old run had no in-progress job. All 12 were subsequently read back as cancelled. The current-head checks, main runs and busy Windows runner were preserved. Machine-readable run/replacement/verification evidence is adjacent in superseded-ci-cancellations.json. This reduces obsolete queued work; it does not certify remaining workflows.

Production remains unchanged. Draft completion, source publication and passing scoped tests are tracked separately from production acceptance.
