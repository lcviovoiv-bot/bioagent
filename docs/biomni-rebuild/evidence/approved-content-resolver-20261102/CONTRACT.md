# Trusted approved-content resolver: isolated integration component

This adds a resolver factory, not an approval route, migration, execution gateway, or production deployment. Source contracts were inspected at `dcb3d659`: `approved-input-evidence.ts`, `store.ts`, `a1-model-policy.ts`, the revision approval route, Prisma schema, and `scientific-data-adapter.ts`. Existing files are unchanged.

## Production wiring and trust

Pass `createApprovedContentResolver({ readSnapshot, hashPlanInputRecords, verifyA1ModelPolicy })` to `ExecutionGrantStore`. The latter two dependencies are mandatory and must be the unchanged existing runtime exports, not request-selected callbacks or permissive fallbacks. `verifyA1ModelPolicy` is a pure verifier with a type-only Prisma import; it needs neither a Prisma transaction nor a database client. `hashPlanInputRecords` receives the real locked plan, its selected owner-scoped files sorted by ID, and a second plan with sealed revision parameters and resource limits. This reuses the exact approval hashing definition without importing the existing store's global Prisma client into the isolated module.

The store already owns the transaction and AgentRun write lock. Every resolver query and `readSnapshot` call must use that same transaction; do not call this factory as proof that an arbitrary caller-supplied authority is approved. Node and its database writers remain trusted. This component does not protect against a compromised control plane.

## Evidence checks

The resolver verifies current approval identity, run plan ID/input hash, locked AnalysisPlan ownership, Project ownership, selected ProjectFile identity/metadata, and the original approval input hash. It rejects missing files, duplicated selections, more than 12 inputs, nonpositive or excessive input sizes, or total input bytes above 256 MiB. It rehashes sealed revision plan parameters/resources and the sealed `sampleCount` against the current file records; a matching frozen plan digest cannot excuse a sample-count/input-hash mismatch. Budget limits are checked against the sealed resources.

Exactly one `approval_evidence` event for the approved revision must exist. Its approval user/input hash and staged schema/run/revision/owner/project/input hash must match. Each input must match selected order, file ID, original name, SHA-256, byte size and `contract_only` isolation. Malformed or duplicate evidence fails closed. This does not assert that live filesystem bytes are verified or isolated; the gateway still must hash staged bytes against these identities before execution.

The model approval row's complete identity, revision, policy hash, configuration version/hash, and embedded policy identity/configuration are checked. The real existing `verifyA1ModelPolicy` additionally verifies policy schema, limits, funding quote and expiry. Receipt/transport data is never an approval source.

Plan and budget digests are SHA-256 of sorted-key JSON, matching `store.ts`'s stable JSON digest for parsed JSON values. The model policy digest remains its existing raw policy JSON hash. These are content digests, not signatures.

## Execution policy snapshot: deliberately missing integration

The baseline has no approved persisted execution policy/image digest source. `readSnapshot(tx, authority)` must therefore read a durable snapshot created **in the same approval transaction** that approved the revision and froze the model policy. Until that integration exists, return null and issuance fails with `approved_content_execution_snapshot_missing`. Do not substitute dispatch environment variables, a current container tag, caller JSON, or a newly invented approval.

`ApprovedExecutionSnapshot` binds schema version, run/revision/user/project/input hash, stable plan/budget digests, frozen model-policy digest, immutable image SHA-256 digest, execution-policy JSON and its stable digest. The resolver validates these bindings and digests. The approval-route owner must define and validate actual execution-policy semantics before persisting this snapshot, including isolation, resources, network, output policy and reference access as applicable. The resolver intentionally does not invent that missing policy schema. Persistence schema, immutable write enforcement, and freeze transaction ordering remain separately reviewed integration work.

## Output compatibility

Outputs come only from the sealed plan's `params.outputFiles`. The resolver allows at most 16 outputs, ASCII aliases up to 180 characters matching ApprovedContent and the existing scientific adapter, and the adapter's csv/tsv/json/txt/png/pdf whitelist. Windows device basenames and case-insensitive duplicate names also reject. These checks must be represented in user-visible plan validation before deployment. The module neither collects artifacts nor authorizes uploads.

This is not yet a unified executor output policy. At `dcb3d659`, Python `a1_sandbox_session.py` uses a 128-character artifact-name bound, rejects `..` within names, and checks suffixes case-sensitively. Thus some names accepted by this TypeScript contract, including 180-character aliases, `a..csv`, and `x.CSV`, are rejected by that Python executor. The frozen execution-policy snapshot must identify the actual executor version and validate its complete policy before approval. Resolving this existing cross-language mismatch is integration work; this draft changes neither Python nor the product-wide naming contract.

## Tests and limits

Tests use owned disposable on-disk SQLite databases with synthetic users, files, approval events, model policies, and a fixture-only execution snapshot table. None constitutes real user approval. The original test extraction used `git show dcb3d659` and Node 24 `stripTypeScriptTypes`; it has been replaced by the portable `tests/fixtures/a1-resolver-baseline-helpers.ts`, directly imported through the repository's existing `tsx` test runner. No environment configuration, local Git history, global database client, or experimental TypeScript stripping API is required at test runtime. Node 22's SQLite runtime support is still required, as with the store tests.

The fixture preserves the exact pure baseline function bodies, with original full commit, source Git blob IDs, raw source SHA-256 hashes, extracted-block hashes, and extraction boundaries recorded in its provenance JSON. Integrity tests normalize only CRLF/LF to tolerate Git checkout conversion. A fixture hash proves this pinned fixture has not changed; it does **not** prove equivalence to current production functions. Any future production helper change requires explicit fixture resynchronization and independent review. Production must import the real exports normally, never the fixture. The test suite exercises resolver behavior, not actual approval-route integration, signing, filesystem byte checks, worker execution, or billing.

No production database, secrets, cloud service, paid compute or Tianhe workload is used. Tests remove only their own generated temporary fixture directories.
