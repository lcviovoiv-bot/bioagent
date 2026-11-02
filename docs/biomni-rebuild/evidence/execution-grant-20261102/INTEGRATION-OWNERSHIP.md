# Execution authorization integration — 2026-11-02

The candidate is based on main dcb3d659. It does not activate A1 or change any production database. Existing research scope, branding, CNY payments/refunds, scientific acceptance, monitoring and rollback obligations remain open where evidence is missing.

## Reviewed design and source of authority

The authenticated approval route persists the approved revision and approver. Node and its database access remain trusted control-plane components. Signing a row cannot protect against a compromised Node process that can rewrite approval rows. Python and workload containers receive no signing private keys. Model registration receipts are a separate protocol and cannot authorize user execution.

The stable manifest binds the approved plan and budget digests, user/project, input identities, output aliases, model/execution policies and pinned image. Transport receipts are excluded to avoid the current upload-before-digest circular dependency. Its resolver must derive all values from authoritative records in the same transaction and apply the real executor's policy limits. Shape validation is not complete execution-policy validation.

Stage and execute use distinct actions. Stage may only receive bounded content into isolated storage; it must not invoke a provider, parse executable inputs or spawn A1. Execute checks the actual sealed vault receipts against the manifest before atomic claim. Missing signatures, invalid identity, cancelled approval or unknown revocation status fail closed. Bearer authentication cannot act as a compatibility bypass.

Signing protocol integration must verify original payload bytes, require strict UTF-8 and exact canonical bytes, and reject duplicate JSON keys, BOM, alternate numeric encoding and purpose confusion. Current TypeScript/Python vector verifies only canonical encoding of one valid manifest; it is not a Python authorization implementation.

## Owned next work

- Coordinator: trusted manifest resolver, reviewed migration, fixed signing/verification protocol, stage/claim/renew endpoints and integration with current approve/cancel/dispatch paths. New execution lease is distinct from Node scheduling lease. No signature adapter or resolver is accepted by this persistence draft.
- A1 owner: sealed input transport, real A1 file-descriptor reader, cancellable deadline, independent watchdog, exact Docker identity journal and cleanup. Journal must bind executionId, instance, startNonce, epoch and daemon identity/full container ID, not only a mutable name. A process-local timer cannot constrain a surviving container after its supervisor dies.
- Independent reviewer: claim/cancel ordering, cross-revision active execution exclusion, lost responses, expiry and recovery. Any claimed/unknown predecessor must block a new revision's start. Review applies to the frozen revision, not future integration.

## Acceptance gates

1. One start across competing instances/databases; all retries reconcile the original execution. Lost claim response and crash around spawn never restore issued state.
2. Cancellation winning the transaction blocks claim. Claim winning first returns cancellation pending until exact process/container stop and cleanup are verified. Do not promise that committing cancellation eliminates every post-claim spawn window.
3. Renew failure, network partition, stale epoch and supervisor death cannot permit uncontrolled continued execution. Clock fault detection and an independent termination mechanism require real runtime evidence.
4. Post-claim terminalization and releasing billing reservations require trusted cleanup and outcome evidence. The candidate deliberately provides no such completion API. A future cleanup endpoint must allow an obsolete/cancelled exact holder to report verified stopping even after the dispatch lease expires; requiring executable authority for cleanup would strand old active grants forever. Cleanup cannot restore start or renewal authority.
5. Run a real approved task on Windows 378's isolated A1 path with actual provider usage and resulting artifacts, then verify revocation, usage reconciliation, monitoring and rollback. Offline synthetic model tests do not satisfy this gate.

Heavy tests remain assigned to Tianhe. Recent NODE_FAIL jobs produced no execution-test evidence and their cleanup status remains unknown; they must not be counted as passes or blindly resubmitted. Existing Windows CI runner remains enabled and is consuming older jobs; it was not restarted during this investigation.
