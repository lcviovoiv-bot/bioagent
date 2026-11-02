# Resource decision event: proposed integration contract

This describes the internal seam in PR 325. It is not an existing A1 RPC
field, an approval, or evidence that A1 selected a resource. Nonempty reference
mounts remain subject to the existing production approval gate.

1. A trusted caller authenticates the producer and validates that its response
   belongs to the exact dispatch. It computes or verifies the existing
   `requestDigest` against the immutable approved run, revision, input, budget,
   plan and any actual wire extras. A digest supplied only by the producer is
   not proof. The caller assigns or verifies a stable, authenticated delivery ID
   unique within the run. This delivery ID is a proposal, not a current A1 field.
2. After binding the response, the caller supplies a schema-1 observation to
   `prepareResourceDecision` using the trusted server registry root. Preparation
   checks the stored approval and plan bindings, verifies the registry manifest
   and file hashes, and returns a process-local handle. Only approved reference
   registry resources are accepted; other retrieval sources require their own
   trusted versioned inventory and are not implicitly supported.
3. The caller enters its existing interactive Prisma transaction and invokes
   `appendPreparedResourceDecisionTx(tx, handle, { leaseToken, requestDigest,
   deliveryId })`. The helper conditionally writes the running, uncancelled,
   unexpired lease and rechecks the approval in that same transaction before
   appending. The caller must propagate errors so the transaction rolls back;
   passing a nontransactional client is unsupported. The outer operation must
   bind all other side effects to the same lease/transaction where required.
4. Retry the whole transaction after a transient transaction or sequence
   conflict, preserving the same authenticated delivery ID and payload. Within
   an active lease, an identical replay returns the existing event; reusing an ID
   for different data fails. A replay after lease expiry, cancellation, terminal
   state or approval change fails rather than acting as a post-completion ACK.

Persisted events use type `resource_decision_v2` and schema 2: run ID, revision,
input hash, verified dispatch digest, delivery ID, and the decisions. Each
decision carries `source`, `resourceId`, `version`, `manifestSha256` and
`selected` or `rejected`. These are observations, not authorization or proof of
complete coverage. The input observation remains schema 1. Draft v1 event
records are not deduplicated against v2; no production producer or consumer of
v1 is known. Before introducing a producer, agree on replay/retention and any
historical migration with consumers rather than silently merging the formats.

The handle captures a point-in-time registry verification. Files are not locked
by a database transaction: immutable registry storage and execution-time
reverification remain separate responsibilities. An arbitrary matching digest,
lease token supplied by an untrusted producer, or fabricated transaction client
does not establish any of the caller's trust guarantees.
