# T35 temporary SQLite prototype receipt

Code SHA: `642cda10947c3318245dcbd00e41b50c35592c80`.
Base: `8fa71ac211d092ccfc0a744d9bf54c586a5447f7`, tree `108cd22e5159136ca28b30008abf0f078bd640c6` (PR333 final tree).

The committed source was rerun: **23 tests passed, 0 failed, 0 skipped**. See exact-sha-tests.log and receipt.json. Python 3.12.14 / SQLite 3.53.1 on Windows. Tests use their own random TemporaryDirectory databases and no application global DB client. No dependencies were installed.

Observed: WAL is active; the independent stale-snapshot write produced extended code 517 SQLITE_BUSY_SNAPSHOT (200ms busy timeout). The unsafe DEFERRED read-only replay control committed, proving why replay also needs a write fence. The actual fenced replay test requires the competing connection with timeout=0 to receive SQLITE_BUSY before the first transaction is released. Subsequent committed revocation rejects replay, with no credential substitution. Natural expiry is checked at the final authorization decision under that fence, not claimed at commit time.

Migration tests preserve legacy columns, reject duplicates/corruption, roll back injected copy/swap failures, prevent three-key REPLACE/UPSERT mutation with recursive_triggers OFF/ON, reject NUL-suffixed digests by byte-length, and prevent unsupported downgrade after a new operation. Operation binding distinguishes same-value/different-target rollbacks and actor/reason/expected-version/kind changes. Publish and rollback values share strict boolean-policy validation. Current/history/audit faults roll back atomically.

Isolation tests exercised ATTACH, VACUUM INTO, SQL load_extension and writable_schema denial; connection/path substitution; close-before-delete cleanup; Windows junction/reparse cleanup and root substitution. External sentinels remained intact. The source does not accept a database path/URL/CLI input. This is an application-level test harness, not an OS sandbox against privileged Python or filesystem actors.

Review fixes included original reason-length validation, deterministic SQLITE_BUSY rather than timing-only replay evidence, and BLOB digest-length enforcement against SQLite NUL truncation. Main agent confirmed independent final review had no remaining blockers before this source commit. Initial implementation mistakes (placeholder count and repeated cleanup) were corrected before the passed runs; no initial failing run was represented as successful. PATH python was a WindowsApps alias, so the installed runtime path was used.

Limits: no shared Prisma schema or production migration/install/bootstrap/auth/A1/worker/API changes. No real provider, licensed data, production DB or paid compute. The reverse-migration fixture uses captured in-memory governance rows and is not a durable backup/recovery implementation. No assurance is claimed for all production database creation paths, actual Prisma transaction scheduling/error mappings, network/browser behavior, general model/skill configuration, or run/event/SSE freezing. The SQL is prototype-only and must not be deployed as production enforcement.
