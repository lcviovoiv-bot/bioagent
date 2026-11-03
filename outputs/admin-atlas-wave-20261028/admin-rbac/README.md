# T31 organization member mutation evidence

Code revision tested: `09d5fcef5acdac3fda1a87a71b035c0a679102c8`.
Base: `b1a5b8824c29e6da3a749d2a4492158a7f4c8d0c`.
Isolated workspace: `E:\ResDomain\_tmp\rbac-sparse-20261028`.

## Delivered scope

- Existing `PATCH /api/organizations/[organizationId]/members` now changes an existing member's owner/member role and active/revoked status. It authenticates through the unchanged `requireLinkedUser` contract; an ops session does not become an organization user.
- SQLite Serializable transaction rereads the actor membership and active organization before querying the target. It protects the primary owner and actor, requires the primary owner's user and active owner membership to exist, uses expected role/status CAS, and verifies an active owner remains.
- Success audit with server-derived actor, target, before/after state and bounded reason commits in the same transaction. Audit failure throws and rolls the membership change back. Lock/transaction conflicts do not retry an old authorization snapshot.
- Existing read-audit canonical payloads retain their previous shape and hash inputs. New successful mutation audits require complete before/after snapshots.
- Standalone `OrganizationMembersPanel` supports loading/error/permission states, pagination and reasoned changes using organization-user auth headers. It is **not yet mounted**; the controller owns any shared UI integration. No browser/UI acceptance is claimed.

## Verification

On the recorded code SHA:

`node node_modules/tsx/dist/cli.mjs --import ./scripts/test-env.ts --test --test-concurrency=1 tests/organization-member-management.test.ts tests/organization-scoped-api.test.ts`

Exit 0; 30 tests passed, 0 failures, 0 cancellations. See `verified-tests.log`.

Coverage includes anonymous/forged identity rejection, current member/owner authorization, cross-organization ID substitution, primary/self protection, allowed grant/demotion/revocation, immediate next-request authority change, stale CAS, invalid role/status/body, cross-origin rejection, inactive organization, pre-request session revocation, actual SQLite audit-insertion rollback and concurrent conflicting writes (one success, one 409).

Request bodies are read incrementally, capped at 4096 actual bytes regardless of Content-Length. Empty chunks are skipped; oversized streams are cancelled without waiting for the cancellation promise. Additional tests cover absent/forged length, multibyte UTF-8, fragmented 4096/4097-byte boundaries, invalid UTF-8, and cancellation that stalls or rejects.

`node node_modules/typescript/bin/tsc --noEmit --incremental false`: exit 0. See empty-success `typecheck.log`. Initial sparse checkout omitted data/config imports; adding those tracked directories resolved the six missing-module errors without code changes.

Targeted ESLint of the five changed source/test files: exit 0. See empty-success `lint.log`. Its first run identified two synchronous effect-state updates in the standalone UI component; commit `09d5fcef` fixes them with keyed organization state and event-driven loading resets.

The dependency directory is a junction to the preinstalled `E:\ResDomain\BioGeniusIntegration\node_modules`; no dependency installation or Prisma generation mutated it. All tests used newly created temporary SQLite databases. Bundled Python was added to the test process PATH only.

## Known blocked/regression check

The broader run including `organization-audit-logger.test.ts` does **not** pass: its before hook runs db push then the whole schema migrator without the canonical notification fixture. The migrator rejects `NotificationTemplate` shape, cancelling 17 tests before audit behavior runs. See `tests-python.log`. The scoped API suite installs that fixture and passes. This existing fixture was not edited. Earlier `tests.log` also records Python WindowsApps alias exit 9009 before the process-local PATH fix.

## Limits and remaining acceptance

- Authentication validates the session before the transaction. Existing auth APIs have no transaction-client parameter; concurrent session revocation is not atomically bound to this transaction. Current organization membership and role are reread in the transaction. No auth/session-core changes were made.
- No platform-admin mutation path, new-member invitation, owner transfer, file/machine/export/share authorization, production execution or paid computation is included. No claim of complete T30/T31/T33 or all 28 entry acceptance is made.
- Successful mutations require durable audit. Auth failures, malformed bodies, unsupported media, oversized bodies and cross-origin rejections do not write audit events. Business denials/transaction failures attempt a separate sanitized denied/error audit after rollback; an audit outage can prevent that failure event. The response never claims such an event persisted.
- Reason is trimmed, limited to 8–500 characters, rejects controls, and is retained only in the audit; arbitrary request fields and raw exception text are excluded. UI asks users not to include secrets. This is not semantic secret detection or redaction.
- This is existing-membership state CAS, not a newly migrated monotonic membership version. Only owner/member and active/revoked are supported; unknown legacy states fail closed.
- Atlas agent independently reviewed the member changes. Its streamed-body findings were addressed in `e99e2ce1` and `3da14c5c`; controller has requested final review. Atlas design and commit `86e7d55ed290fe8107c33848b07666bb4ce01b82` were reviewed read-only by this agent; no authentication/data/cache blocker was found, with UI-state robustness recommendations sent to the controller.
