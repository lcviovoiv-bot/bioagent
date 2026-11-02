# T35 database contract and rollback migration proposal — NOT APPROVED FOR EXECUTION

This is a design document only. No DDL, migration, publishing change, rollback implementation, authorization change, or new test described below has been executed by this revision. Independent design approval, implementation ownership and isolated acceptance are required before any deployment. Existing read-only history tests do not prove these proposed guarantees.

The implemented package remains an internal lookup of `flags/agent-runs.admission.global`. It returns only the requested version and boolean, rejecting missing, duplicate, malformed, oversized or unreadable history. It does not freeze a run or provide immutable history. The original source baseline was `ade40bd79a81c457545143188fe776bf6283b267` / tree `fd33f8779f8050253eb6075146cc196885ba173b`.

## Observed gaps and scope

`PlatformConfigChange` has a unique requestId but no unique namespace/key/version, operation kind, expected input version, rollback target or immutable-row enforcement. Existing PUT replay compares actor/key/value/result version, but ignores reason and unrecognized operation fields. A real isolated diagnostic returned 200 for a repeated request that claimed a nonexistent rollback target; no rollback route exists. A future rollback cannot reuse this weak comparison.

Request-start authorization rejects already revoked sessions, but cannot establish safe concurrent revocation during a write. Ordinary historical publications remaining unchanged does not prove protection from direct SQL edits. UPDATE/DELETE triggers alone are insufficient: with SQLite `recursive_triggers=OFF`, `INSERT OR REPLACE` may replace a row without invoking the delete guard. A new design must reject conflicting INSERTs before replacement occurs, independent of that pragma.

## Required persistent contract

Retain all current columns and historical actor/reason values. Add:

- `operationKind TEXT NOT NULL`, with values legacy, publish or rollback. No INSERT default is allowed after enforcement.
- `expectedVersion INTEGER NULL`, nullable only for historical legacy rows.
- `rollbackTargetChangeId TEXT NULL`, present only for rollback; it identifies an immutable target row in the same namespace/key. Target version is obtained from that exact row and is also bound in the request digest.
- `requestPayloadHash TEXT NULL`, nullable only for legacy; new values must be canonical lowercase SHA-256.

Add UNIQUE(namespace,key,version) alongside existing id and requestId uniqueness. A table CHECK must admit historical legacy rows with all three new bindings NULL and require complete bindings for new publish/rollback rows. New inserts of operationKind=legacy must be prohibited by an INSERT trigger installed after the migration copy, not merely discouraged by application code. Validate integer safe ranges, version=expectedVersion+1, target existence/scope and target.version<=expectedVersion. These checks are additional to complete application value validation.

The canonical request digest must bind namespace, key, operation kind, exact target change ID and target version, expectedVersion, authenticated actor ID, normalized reason and canonical after-value. Two target rows with the same boolean are distinct operations. A requestId reused across publishing and rollback must conflict unless every bound field matches. Legacy requests remain explicitly legacy; do not invent hashes, expected versions or rollback targets from afterJson.

## Phase 0 — inventory, authorization and stop conditions

Assign owners for shared Prisma schema, migration tooling, bootstrap paths, auth-adjacent transactional checks and all configuration writers before implementation. Freeze configuration writes across every application instance/job during migration. Record actual database path, journal mode, engine version, schema fingerprint, row counts and a verified backup. Do not run against production under this proposal.

Run read-only preflight for duplicate id/requestId/namespace-key-version, nonpositive/noninteger/unsafe versions, malformed JSON, invalid current flags, inconsistent current version/value versus latest history, broken version sequences and unknown writers. Duplicates or contradictory history require explicit reviewed remediation; do not delete rows or choose a winner automatically. Inventory external SQL consumers and any non-SQLite deployment separately. If foreign keys reference the history table, stop for a reviewed dependency-aware rebuild plan rather than assuming none exist.

## Phase 1 — compatibility release without rollback

Prepare a single common publish/rollback writer and a schema/enforcement readiness check. Keep rollback disabled. Maintain the existing read-only helper and application behavior until the migration is approved. All new writer code must fail closed when the required version/trigger/index contract is missing; it must not fall back to the legacy PUT implementation. Keep body/secret/value validators shared to prevent a rollback-only bypass.

The migration is not an ordinary `prisma db push`: SQLite cannot safely add required non-null operation metadata to populated legacy rows without an explicit mapping. `scripts/apply-biomni-schema.py` currently advertises additive-only behavior; do not quietly expand it to destructive table replacement. A dedicated, reviewed migration entry point is required.

## Phase 2 — populated legacy database upgrade

With all writers paused, take a database-consistent backup (including WAL state using the SQLite backup/checkpoint protocol; do not copy only a live main DB file). Acquire the migration write lock with BEGIN IMMEDIATE and re-run preflight inside the lock. Any lock/preflight failure rolls back and leaves writers disabled.

Create `PlatformConfigChange_v2` with the full reviewed original column definitions, existing constraints/defaults and new binding columns. Do not add a NOT NULL column to the populated original table with an invented value. Copy with an explicit column list:

```sql
INSERT INTO PlatformConfigChange_v2
  (id, namespace, key, requestId, version, beforeJson, afterJson,
   reason, adminUserId, createdAt, operationKind, expectedVersion,
   rollbackTargetChangeId, requestPayloadHash)
SELECT id, namespace, key, requestId, version, beforeJson, afterJson,
       reason, adminUserId, createdAt, 'legacy', NULL, NULL, NULL
FROM PlatformConfigChange;
```

The v2 table CHECK permits those legacy rows during copy. Verify counts and a deterministic full-row comparison of every original column. Only after successful comparison, and only under the reviewed no-external-FK prerequisite, replace the original table inside the transaction. Create all exact indexes and triggers, including no-new-legacy and INSERT collision guards, then validate their canonical definitions. Commit only if integrity_check, foreign_key_check, schema fingerprint and preserved data comparisons pass. Crash/fault injection must demonstrate rollback before commit leaves the original database usable and no partially enforced state is accepted.

## Phase 3 — enforcement independent of recursive_triggers

The following is a core guard sketch for review, not a complete executable migration. Install only after the legacy copy. It must coexist with operation-binding INSERT checks, uniqueness and unchanged historical constraints:

```sql
CREATE TRIGGER PlatformConfigChange_no_replace
BEFORE INSERT ON PlatformConfigChange
WHEN EXISTS (
  SELECT 1 FROM PlatformConfigChange AS old
  WHERE old.id = NEW.id
     OR old.requestId = NEW.requestId
     OR (old.namespace = NEW.namespace AND old.key = NEW.key
         AND old.version = NEW.version)
)
BEGIN
  SELECT RAISE(ABORT, 'configuration_history_identity_conflict');
END;

CREATE TRIGGER PlatformConfigChange_no_update
BEFORE UPDATE ON PlatformConfigChange BEGIN
  SELECT RAISE(ABORT, 'configuration_history_immutable');
END;

CREATE TRIGGER PlatformConfigChange_no_delete
BEFORE DELETE ON PlatformConfigChange BEGIN
  SELECT RAISE(ABORT, 'configuration_history_immutable');
END;
```

The BEFORE INSERT guard must reject conflicts on each of id, requestId and the version tuple, including replacement that changes all other identity fields. It also rejects INSERT...ON CONFLICT DO UPDATE before any replacement/update path. Legitimate idempotent retries must first resolve and compare an existing full operation; they do not attempt a duplicate INSERT. Do not rely on recursive_triggers=ON for safety and do not present triggers as protection against a privileged actor dropping them. Full guard definitions must be pinned and checked, not just trigger names.

## Phase 4 — every database creation and restore path

One reviewed enforcement installer/verifier must serve fresh databases, upgrades and restores. Prisma table generation alone does not install raw SQLite triggers. The schema readiness check must refuse configuration writes if columns, constraints, unique indexes or exact guard definitions are absent/altered, or if operation binding cannot be validated.

Concrete entry points to update and verify in a future implementation:

- `package.json` db:push and db:reset: after generation/reset, install and verify enforcement before seed or enabling a writer. Direct raw prisma commands must not yield an accepted writable governance database.
- `scripts/vercel-build.sh`: its prisma db push / packaged seeded SQLite path must include enforcement before packaging.
- `src/lib/db.ts` and `src/lib/sqlite-additive.ts`: copied `/tmp` demo databases and runtime bootstrap may only verify an already migrated governance schema or remain write-disabled; they must not silently rebuild populated history. The existing test-mode additive bypass cannot bypass governance write readiness.
- `scripts/apply-biomni-schema.py`: preserve its additive-only promise. Use a separate approved upgrade tool for the table rebuild; the additive installer must not claim rollback readiness by creating only part of the contract.
- Test/CI initializers, including `tests/run-admission-db.test.ts`, `tests/run-admission-policy.test.ts`, `tests/biomni-admin.test.ts` and every other configuration-writing test that invokes prisma db push, must call the same installer or deliberately test fail-closed behavior. Ad-hoc CREATE TABLE fixtures are not evidence of production enforcement.
- Backup restore, new environment provisioning and copied seed databases must run the same verifier before any writer is admitted. Missing guards after reset/restore must produce a controlled unavailable error, not recreate defaults on a live request.

The implementation must attach a repository-wide rg inventory of remaining db-push/reset/CREATE TABLE/seed/copy paths and their disposition. A static list in this proposal is not proof all entry points are covered.

## Phase 5 — transactional publishing and rollback

For both operations, apply the entire current publishing contract again: allowed namespace/key, per-key strict schema (the admission key accepts only one boolean enabled field), secret-key and secret-value screening, finite numeric values, recursive array/object/string limits, serialized size limit, bounded reason/requestId, valid expectedVersion and safe version increment. Rollback must revalidate historical afterJson using the current contract; a corrupt or newly forbidden target must fail closed without changing current state. Bind the resulting canonical value, not unvalidated raw text, to the operation digest. Scope this migration to reviewed namespaces; do not claim one boolean validator governs every namespace.

Resolve credentials from the request using existing CLI-first/browser semantics and preserve the selected kind/tokenHash/adminId. In the same Serializable write transaction, recheck that exact session is unrevoked/unexpired and the same administrator is active/super before returning a replay or performing mutation. A selected credential revoked mid-operation must not be replaced with a different valid cookie/header. Re-read current version, load the exact target within the same namespace/key, compare the full operation digest for replay, then atomically update current configuration and append the bound history row. Audit failure rolls back all mutations.

For P2002/P2034 or SQLite BUSY/BUSY_SNAPSHOT, do not retry the old callback with cached authorization or return a guessed success. Any bounded retry is a new transaction with fresh authorization, current-version and target checks. An exact committed winner may be returned only after that authorization check and complete operation comparison; otherwise fail closed. Transaction commit is the authorization linearization point. Revocation after a committed operation cannot retroactively undo it.

## Phase 6 — isolated acceptance required before activation

All items below are planned and unexecuted by this documentation change:

1. Upgrade populated legacy data: preserve each original field, timestamps and row counts; legacy rows have explicit null bindings; new rows cannot use legacy. Exercise empty DB, old schema, duplicate versions, corrupt current/history, crash during copy/swap and failed verification. No silent repair.
2. Run fresh creation, normal upgrade, reset, seeded build, `/tmp` copy and backup restore through the same verification. Delete or alter each trigger/index and ensure the writer refuses service. Compare exact schema fingerprints across accepted paths.
3. With recursive_triggers both OFF and ON, attempt INSERT OR REPLACE and REPLACE INTO collisions separately on id, requestId and namespace/key/version; include collisions where the new row changes all other keys and one new row conflicts with different old rows. Assert abort, unchanged full historical rows/current config/counts, and no trigger/audit loss. Also test UPDATE OR REPLACE, ordinary UPDATE/DELETE, UPSERT DO UPDATE and valid nonconflicting inserts.
4. Verify same-value/different-target rollback requests, cross-route requestId reuse, changed reason/actor/expectedVersion, identical replay, unknown or cross-key target, malformed/secret/oversized target and publication schema changes. Inject a history/audit failure and verify current configuration plus history roll back together. Run all existing publishing validation regressions, not only boolean fixtures.
5. Two independent connections to one isolated SQLite file, journal_mode=WAL: connection A begins DEFERRED/Serializable transaction and reads the chosen session/policy; barrier pauses A. Connection B revokes that session (separately test expiry/admin downgrade/deactivation), commits, then A attempts the configuration/history/audit write. Confirm A cannot upgrade its stale snapshot: record actual SQLite extended result or Prisma mapping (BUSY_SNAPSHOT/P2034 as applicable), no current/history/audit mutation, and fail-closed API result. If the driver schedules differently, instrument exact barriers and prove the observed ordering rather than label a generic busy error BUSY_SNAPSHOT.
6. Exercise the actual application retry path after the WAL failure: a fresh transaction must observe revocation and refuse replay/mutation even when another browser/CLI credential remains valid. Also test A committing before B as a separate allowed ordering; do not falsely require retroactive reversal.
7. Add concurrent publication/rollback CAS races, duplicate request races, legacy replay conflicts and target immutability. Keep all resources temporary and independent; record exact source SHA, engine, journal/pragma settings and original logs. DB-helper tests do not establish browser/network or A1 execution acceptance.

## Rollout and downgrade order

Activate rollback only after schema/guards, all entry points, common writer, selected-session authorization and tests are independently approved. First deploy compatible readers and paused writers, then migrate under the write fence, verify, deploy/enable only new bound writers, and finally enable the rollback endpoint. Legacy binaries must never write against the new schema; absence of binding fields must fail rather than default to legacy.

On failure BEFORE migration commit, transaction rollback plus verified original backup permits the old application to resume after review. On failure AFTER commit but BEFORE any new bound history, pause writers, use the verified pre-migration backup only after confirming no intervening accepted data, then restore the old binary; retain the failed new database for diagnosis. After any new-format operation commits, do not drop columns/guards or restore an old backup as an ordinary downgrade: that would discard accepted history/targets. Keep writers disabled/read-only and use forward repair or a separately approved loss-accounted restore/reconciliation procedure. An old binary may be used only if proven read-only compatible; never remove guards merely to make its writes succeed.

## A1 boundary

No A1/controller/worker/auth-core/schema changes are authorized by this proposal. New-run admission still needs owner-approved transaction integration, idempotent winner handling, atomic policy snapshots and event/SSE compatibility tests. This package does not claim a kill switch, run version freeze, production migration or usable rollback.
