# T35 database contract: scope and proposed migration

Baseline: ade40bd79a81c457545143188fe776bf6283b267, tree fd33f8779f8050253eb6075146cc196885ba173b.

This package implements only an internal historical lookup for flags/agent-runs.admission.global. It selects at most two matching rows and returns only the requested version and boolean. Missing, duplicate, malformed, oversized or unreadable history returns unavailable. No public API, rollback write, A1 route, worker, auth, shared schema or migration is changed.

The current history is mutable. A well-formed unique observation is not proof of immutable configuration or a frozen run snapshot. Tests show ordinary publications preserve earlier rows; they do not prove privileged SQL cannot alter history. Runtime admission still has no consumer.

## Confirmed persistence gaps

PlatformConfigChange has globally unique requestId, but lacks a namespace/key/version unique constraint, immutable-row guards, operation kind, expected input version and rollback target. PUT checks actor/key/afterJson/result version on retries; it does not compare reason and ignores unknown operationKind/rollbackTargetVersion fields. The diagnostic test repeats one request with changed reason and a nonexistent rollback target and records the response. This is evidence about the existing endpoint, not a supported rollback. No second rollback route exists, so cross-route idempotency is unimplemented, not tested as safe.

Request-start authorization rejects sessions already revoked and administrators already demoted/disabled. It does not prove a session revoked during request execution cannot write. No claim of concurrent revocation safety is made here.

## Proposed migration requiring separate ownership and review

1. Preflight all PlatformConfigChange rows. Report duplicates by (namespace,key,version), invalid/nonpositive versions, malformed JSON and current-row/history mismatches. Do not delete duplicates or guess historical targets automatically. Stop if any cannot be reconciled by reviewed evidence.
2. Add operationKind (legacy/publish/rollback), expectedVersion (nullable only for legacy), rollbackTargetChangeId (nullable except rollback), and requestPayloadHash (nullable only for legacy). Retain adminUserId and reason as historical facts. New hashes must bind namespace, key, operation kind, exact target change ID and target version, expectedVersion, actor ID, normalized reason and canonical after-value. A rollback to another historical row with the same boolean must produce a different request hash. A request ID reused across operations/routes must conflict unless the complete operation matches.
3. Add a UNIQUE(namespace,key,version) index after audited preflight. Enforce immutable history with BEFORE UPDATE/DELETE rejection triggers. Add operation/target constraints or validate within the sole write service in addition to DB guards. Preserve old rows as legacy without fabricating operation hashes, expected versions or rollback intent. Specify migration and downgrade compatibility before deployment.
4. Share one transactional write service across publish and rollback. Resolve the caller from trusted request credentials; retain the selected session kind/hash/adminId. Within the write transaction recheck the same session expiry/revocation plus administrator active/super status before replay or mutation. Do not fall back to another credential after revocation. Load target by exact immutable ID constrained to the same namespace/key; validate target JSON; compare current version; append a new current version and history row atomically. Never overwrite the target history row. Persist target identity even when values coincide.
5. On unique/serialization conflict, re-read only a committed exact operation winner after renewed authorization; otherwise fail closed. Do not reconstruct success from afterJson alone. Test atomic rollback on injected history failure and concurrent publish/rollback/CAS interleavings with independently controlled connections.
6. Backward compatibility: until all writers include operation binding, do not enable rollback. Existing generic PUT writers must not bypass the new service. For legacy request IDs, reject ambiguous replays rather than invent a matching target. Migration must explicitly define this behavior and preserve legacy audit data.

## Separate A1 integration requirements

Run admission requires owner-approved integration: transactionally recheck an idempotent run winner before policy lookup, then create only allowed new runs and persist a version/source/value snapshot atomically. Existing runs and exact replays retain their prior admission semantics. P2002/P2034 handling, event sequence, SSE consumers and policy-publication races require separate tests. This package implements none of those operations and must not be presented as run freezing or a kill switch.

## Required acceptance before write rollback

Use an isolated database migrated from representative legacy rows. Verify duplicate detection, append-only triggers, per-version uniqueness, same-value/different-target requests, cross-route request collisions, changed reason/actor/expectedVersion, revoked browser and CLI sessions, valid dual credentials without fallback after selection, admin downgrade/disable during an operation, publication races, injected audit/history failures, unknown target versions, current configuration consistency and historical row retention. Production authorization and migration execution are outside this work package.

## Concrete DDL sketch for review only (not executed)

First run the read-only duplicate query:

```sql
SELECT namespace, key, version, COUNT(*) AS copies
FROM PlatformConfigChange
GROUP BY namespace, key, version
HAVING COUNT(*) <> 1 OR version < 1;
```

After a reviewed repair/backfill and coordinated writer rollout:

```sql
CREATE UNIQUE INDEX PlatformConfigChange_namespace_key_version
ON PlatformConfigChange(namespace, key, version);
CREATE TRIGGER PlatformConfigChange_no_update
BEFORE UPDATE ON PlatformConfigChange BEGIN
  SELECT RAISE(ABORT, 'configuration_history_immutable');
END;
CREATE TRIGGER PlatformConfigChange_no_delete
BEFORE DELETE ON PlatformConfigChange BEGIN
  SELECT RAISE(ABORT, 'configuration_history_immutable');
END;
```

Additional columns should be explicit Prisma fields: operationKind String, expectedVersion Int?, rollbackTargetChangeId String?, requestPayloadHash String?. The migration backfills existing entries as legacy under exclusive migration control. Do not leave an insert default that lets old writers silently create new legacy rows after enforcement. A reviewed INSERT guard must reject missing operation bindings on new rows, and the application must be rolled out in the same compatibility window. rollbackTargetChangeId must identify an existing same-namespace/key/version row; namespace-only foreign keys do not establish this. Do not apply this sketch until SQLite/Prisma migration behavior, all writers and deployment rollback have been independently reviewed.
