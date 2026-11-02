# T35 disposable SQLite prototype

**Test model only. Not a migration tool, Prisma adapter, API, production publisher, or A1 integration.** This package does not alter the shared schema or install production enforcement. The proposal remains subject to separate implementation review and deployment approval.

Run from repository root using an installed Python 3.12+ with SQLite WAL support:

```text
python -m unittest discover -s tests -p test_t35_migration_prototype.py -v
```

On this Windows host, PATH `python` is a WindowsApps alias; verification used `C:/Users/LC/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/python.exe`. No packages are installed. Running prototype.py directly refuses execution; no path, URL or environment database configuration is accepted.

## Isolation and trust boundary

The factory creates its own random TemporaryDirectory and empty model.sqlite. Every connection is registered, uses mode=rw for that exact file, verifies root/file identity and rejects symlinks and Windows reparse points. Connection-level set_authorizer denies ATTACH/DETACH (including VACUUM INTO), SQL load_extension and unsafe directory/writable-schema PRAGMAs. Extension loading starts disabled. Operation inputs are bound values; production-like methods execute only built-in SQL/DDL. Tests deliberately execute fixed attack statements against the private fixture connection to verify the denial rules. No arbitrary SQL or database path comes from a request, CLI or environment.

This is not an OS/Python sandbox. Trusted test code can access Python internals or open independent SQLite connections; privileged code can remove callbacks/triggers, change files or invoke C APIs. Raw test connections and callbacks are instrumentation, not an exposed application API. The configured OS temporary parent and test interpreter must be trusted. File identity checks do not promise resistance against a malicious same-user process swapping parents between checks. On unsafe cleanup entries the finalizer is detached and cleanup fails closed; registered connections close before ownership/reparse checks and deletion. Only the factory-owned directory is ever scheduled for cleanup.

## What the model exercises

- Populated legacy history rebuilt in one BEGIN IMMEDIATE transaction, preserving every original history column and current row, with explicit legacy/null operation metadata. Unknown scopes, broken sequences, duplicates, malformed policy, current mismatch or external history FK stop migration without repair.
- Full table/index/trigger readiness verification; three-key BEFORE INSERT guard plus UPDATE/DELETE guards. REPLACE/UPSERT cannot bypass identity protection with recursive_triggers OFF or ON. New legacy writes are rejected.
- A single fixed-policy publish/rollback writer. Canonical operation identity binds operation, target ID/version, actor, reason, expected version and after-value. Same-value/different-target and cross-operation request reuse conflict. Legacy request identities cannot silently replay as new bound operations.
- Both publication and historical rollback values are revalidated as exactly one boolean enabled property. Duplicate JSON keys, unknown/secret fields, strings/numbers/nonfinite values, oversize JSON, invalid scope, reason/requestId and unsafe versions are rejected. This narrow shape makes secret strings impossible; it is not a generic model/skill configuration validator.
- Current value, immutable history and audit change atomically, including injected failures. In-memory captured governance rows allow a model-only reverse migration before any new-format history; new accepted operations block downgrade. This is NOT a durable backup/crash-recovery implementation or a proof for all real deployment entry points.

## Authorization, replay and time

Every operation, including identical replay, first obtains BEGIN IMMEDIATE. Initial and final checks use the exact selected browser/CLI fixture credential, session expiry/revocation and active/super actor. No fallback to another credential occurs. There are no automatic retries or cached-success recovery paths.

Authorization linearizes at the **final session check under the write fence**, not at commit time. A revocation committed before the fence is observed and denied; a competing revocation cannot commit while that fence is held. Natural expiry before the final check is denied. Natural expiry after that check does not retroactively cancel the admitted operation, even if expiry precedes commit. Tests explicitly cover this boundary; do not describe it as “unexpired at commit.”

The suite uses two independent threads/connections and bounded barriers. An intentionally unsafe DEFERRED read-only replay control demonstrates that an obsolete authorized snapshot can commit without a write conflict. A stale snapshot write records SQLite's actual BUSY_SNAPSHOT name/code. The real fenced replay test requires the competing revocation's BEGIN IMMEDIATE to return SQLITE_BUSY before replay is released, then revokes and confirms the next replay is denied. Engine version, WAL mode and busy timeout are printed in evidence. These are Python sqlite3 semantics, not proof of Prisma's transaction scheduling, error mappings or a production HTTP boundary.

## Remaining acceptance

Shared Prisma schema changes, production DDL/bootstrap/install/restore entry points, durable verified backup, real request credential selection, general configuration schemas, migrated production data, real Prisma/HTTP concurrency, A1 run snapshots and event/SSE compatibility remain unimplemented. Tests do not run a production DB or paid computation. Trigger enforcement does not prevent privileged DDL or fabricated new rows via trusted SQL access. This prototype must not be deployed as the production migration/writer.
