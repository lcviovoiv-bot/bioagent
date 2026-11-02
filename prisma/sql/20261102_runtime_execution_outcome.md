# Execution outcome receipt v1 — contract-only, not enabled

This migration and the two TypeScript modules introduce authenticated execution-outcome **claims**. They do not prove cleanup, measure resource usage, choose a billable amount, transition a grant to terminal, produce RuntimeBillingCloseEvidence, or change a wallet. No worker, HTTP route, Python executor, remote signer, production key registry, or production dispatch-binding writer is connected in this batch.

## Signing contract

The token is `bga-execution-outcome-v1.<body>.<signature>`. Both encodings are unpadded canonical base64url. `body` is the UTF-8 encoding of the exact compact JSON produced by `executionOutcomePayloadJson`; all string values are restricted to ASCII. The Ed25519 signature is exactly 64 bytes over the ASCII bytes of `bga-execution-outcome-v1.<body>`. Model-registration, HMAC, and KMS receipt protocols are not accepted. No cryptographic algorithm negotiation or fallback exists.

JSON field order is fixed:

`schemaVersion, alg, deploymentId, signerId, kid, runId, revisionId, revision, userId, projectId, approvedContentDigest, requestDigest, dispatchId, executionId, instance, startNonce, epoch, terminalStatus, cleanupSourceDigest, meteringDigest, seq, issuedAtMs`.

`schemaVersion=1`, `alg=Ed25519`; revision, holder epoch, and sequence are positive safe integers; issuedAtMs is a nonnegative safe integer in Unix milliseconds. Holder epoch remains the existing grant protocol's counter, not a timestamp. Unknown/missing/duplicate fields, alternative number spellings, negative zero, whitespace, alternate escapes, key order, noncanonical base64url, invalid UTF-8, unsafe integers, accessors, and algorithm substitutions are rejected. Digest fields are lowercase 64-digit SHA-256 hex strings. Terminal status is completed, failed, or cancelled. The canonical helper and independent literal JSON test vector specify the Node contract; cross-language implementation/vector agreement is still required before an executor integration.

## Authority and revocation

The key registry is server-owned, separate from model-registration configuration, and keyed by kid. Each entry pins deploymentId, signerId, Ed25519 SPKI public key, explicit active/retired/revoked/disabled status, and mandatory validity bounds. Active and retired keys verify only while both receipt issuance and current verification time are in the configured interval. Revoked and disabled keys always reject. Historical receipts are not exempt from the current revocation policy. No request field may install a registry or choose its authority.

The verifier returns a process-local, frozen capability backed by a module-private WeakMap. A TypeScript cast, object spread, JSON round trip, or caller-provided verified flag cannot manufacture that capability. This is an in-process API boundary, not a security boundary against arbitrary code execution or an operator with direct database access.

The store obtains a writer lock on AgentRun, checks canonical grant/outcome schema, checks current DB run/revision/grant identity and complete holder tuple, validates and hashes the frozen grant manifest, and checks a separately persisted dispatch binding. It re-verifies the original token using its own server-owned registry and clock in that transaction. The dispatch row also pins the SPKI fingerprint so changing the key material behind an unchanged kid cannot silently change the authorized signer for that dispatch. Only claimed/unknown grants can receive new records. An exact previously persisted token remains idempotent after a later terminal grant transition, after the same complete binding and key revalidation; terminal grants cannot receive a new sequence or conflicting payload. Lease expiry does not establish termination; expired/unknown grants can submit authenticated observations without being released.

`RuntimeExecutionOutcomeDispatchBinding` must eventually be written by a separately reviewed dispatch-authority producer using server-owned approved content, the exact transport request, configured deployment/signer/key, and the actual claimed holder. It must exist before accepting an outcome and must never be copied from the incoming outcome payload. This batch deliberately implements no production writer or backfill. Missing rows fail closed. Tests label their direct inserts as synthetic authority in newly owned SQLite databases.

`verifiedAtMs` and `signature_authenticated_v1` are immutable observations of verification, **not permanent authorization**. Any future terminal/cleanup/billing consumer must re-verify the raw token against current key policy and compare the durable dispatch/grant bindings. It must independently validate and retrieve the cleanup evidence referenced by cleanupSourceDigest, and the metering evidence referenced by meteringDigest. A signed digest can refer to missing, incomplete, unknown, or false data; signature success never upgrades that data to trusted cleanup or pricing. Revocation concurrent with a later consumer must be governed by that consumer's authority transaction; no globally synchronized registry-revocation service is implemented here.

## Persistence and replay

Apply `20261102_runtime_execution_outcome.sql` only as an explicitly reviewed migration. It creates two empty tables and append-only triggers. Application startup does not run DDL or infer evidence for existing rows. The readiness check rejects missing triggers, older/constraint-stripped schema, and schema mismatch. Operators must inspect any pre-existing same-named tables and perform an approved migration; CREATE IF NOT EXISTS is not a repair mechanism.

The receipt stores original token, exact canonical payload, domain-separated payload digest, SPKI fingerprint, verification time, and verification result. Triggers reject UPDATE, DELETE, and duplicate-key INSERT including REPLACE/IGNORE, without relying on recursive trigger settings. The writer never uses replace/upsert and serializes on the run before comparing sequence state. Run/revision/dispatch plus seq form the identity; holder, owner, request and signer are pinned by the immutable dispatch row and verified grant.

An exact previously stored token/payload is idempotent after current signature/key and DB binding validation, even if a later sequence has been accepted. A different payload at an existing sequence conflicts. An unseen sequence below or equal to the latest is stale. A new higher sequence cannot change terminal status or move issuedAtMs backward; it can carry later cleanup/metering *claims*, without authorizing their use. No table lookup or replay can change a grant state or settle funds.

## Validation limits

Local tests use real freshly generated Ed25519 key pairs and two real SQLite connections, no cloud/network/provider or paid service. They cover canonical encoding, signature/key/window rejection, schema readiness, DB binding, provenance capability, replay/conflict, transaction serialization, and append-only triggers. They do not establish that any production executor signed a truthful outcome or that a deployment is ready. Production integration, independent security review, authoritative dispatch writer, cleanup/usage producers, revocation operations, cross-language vectors, and end-to-end funding close remain separate work.
