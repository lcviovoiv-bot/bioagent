# Guardian-v2 model bridge — proof/IPC contract proposal v1

Status: READ-ONLY MAPPING + DESIGN ONLY. No runtime implementation or activation. Baseline: `D:\BioAgent-authorized-execution-20261102`; source identities and exact definition lines are in `source-map-v1.json`. Node peer proposal: `D:\BioAgent-model-request-20261103\design-v1.md`. wire-v2 remains untouched. This proposal must be jointly reviewed with the Node owner before implementation.

## 1. Existing seams and concrete gaps

- `a1_control_main.py:25` deliberately refuses guardian-v2. Keep this until a complete validated model bridge and execution-session descriptor are available. `configure_guardian_controller_agent` supplies the execution callback only, not model admission.
- `LedgeredModelBroker.prepare_for_run` prepares final immutable provider bytes and validates a trusted prompt ceiling against those exact bytes. `reserve_prepared` and `finalize_prepared` are the usable split seams. `complete_for_run`, `complete_prepared`, `GuardianModelSender.__call__`, and `LedgeredService.complete` are NOT v2 paths: they may call the provider/cache without the required single-use sender gate.
- `ModelLedger.open_guardian(path, expected_instance_id)` checks an existing private database/inode/schema; `acquire_broker_lease` is the existing OS ownership lease. Do not call the legacy constructor or `create_guardian` to repair absence. `guardian_registration_controller` verifies the existing registration. `Reservation.is_new` is necessary but is not a committed readback proof.
- `calls` already contains request_id, payload_digest, prompt_ceiling, completion_limit, reserved_cost, status, usage, actual_cost, response BLOB, and response_sha256. Status is reserved/unknown/overrun/settled. There is no complete versioned per-call public readback method. Add a narrow witness adapter using this exact guardian-opened ledger, held lease, lock, and verified connections. Never create another billing ledger.
- The ledger schema digest covers its schema. Do not add allocation/proof/delivery tables to ModelLedger: that would change its pinned schema. Bridge lifecycle facts belong to a separate guardian-owned journal, with no independent money totals.
- `model_ledger.finalize` usage-overrun retains an unresolved overrun. Its cost-overrun branch actually adjusts aggregate committed/reserved amounts while leaving the call overrun. Evidence must report these exact values; neither overrun form is settled or refundable.
- `a1_guardian_ipc` supports execute/stop/status/recover_result, 65,536-byte frames, private directories and SO_PEERCRED. `GuardianExecutionSession.from_private_fd` is the existing exclusive inherited-FD pattern. Model request/ACK kinds can use execute on a distinct model-controller socket without broadening the generic method allowlist.
- `GuardianNodeClient` owns a dedicated runtime-service bearer with private-file custody. Its transport path allowlist and the Node grant-service Operation/parser need narrow model-admit/model-report integration by the shared-entry owner; they currently reject these operations.
- Node has a dispatch-pinned runtime principal and an Ed25519 outcome public-key registry/verifier contract. There is no Python outcome signing implementation or proven model-witness signer custody in the inspected files. These are real remaining implementation/deployment seams, not permission to accept an always-success verifier.

## 2. Responsibility and custody

Guardian parent is the sole ModelLedger writer and owns the existing broker lease, Node runtime credential, approved snapshots and private bridge journal. Trusted provider child receives only a one-shot request, fixed provider profile, and provider credential through an exclusive private descriptor; it gets no Node bearer, ledger capability, ledger path, signer access or model-controller capability. Spawn rather than fork; do not claim same-UID trusted children are separate DAC security boundaries.

The lower-privilege A1 controller gets only model/EXEC IPC client capabilities. No provider key, Node bearer, signing key, arbitrary destination/header control, ledger FD or cached-response recovery authority crosses that boundary. Reuse the existing distinct-controller-UID + SO_PEERCRED + launcher-owned private-FD custody. Capability possession alone never overrides the peer UID.

Candidate owned new Python files:

- `a1_guardian_model_bridge.py`: serialized prepare/allocation/admit/reserve/readback/sending/finalize/delivery/report state machine; permanent dispatch quarantine.
- `a1_guardian_model_journal.py`: append-only lifecycle facts, monotonic allocation and one-shot send/delivery barriers; no rates or mutable money totals.
- `a1_model_ledger_witness.py`: exact same-ledger readbacks and typed evidence construction; immutable registration/pin verification; never reserve/finalize through a second ledger.
- `a1_guardian_model_evidence.py`: strict versioned canonical forms and domain-separated envelope/signing adapter. No arbitrary `sign(bytes)` API exposed to controller or provider child.
- `a1_guardian_provider_sender.py` plus a narrow provider wire helper if needed: fixed HTTPS destination/profile, bounded TLS/HTTP, single-use sending and permanent final-write deny.
- `a1_guardian_model_session.py`: low-privilege model IPC client, receipt ACK, no cached replay.
- `a1_guardian_model_llm.py`: A1-compatible model adapter. Preferred reuse is ChatOpenAI's parsing over a mandatory custom httpx transport that maps its one fixed chat request to IPC, with retries=0, streaming=false, no network fallback, no proxy, and fixed dummy local origin. Do not call the legacy broker factory. Validate all sync/async entry points against the actual locked A1 source before choosing this adapter over BaseChatModel.

Shared edits remain main-owner integration: launcher model socket/descriptors/lifecycle control; `a1_control_main` guarded v2 branch; Node client allowlist; any public ledger readback seam; Node entry parsing/auth and closing high-water inventory. Node owner owns admit/report persistence/verifier adapter. No TS changes in this work package.

## 3. Canonical identities and the two pin namespaces

Keep `a1_model_registration` binding/registration canonical bytes and existing hashes unchanged. `registrationId` is exactly existing `registrationDigest`; it commits ledgerInstanceId and bindingDigest via existing registration metadata. Never replace it with an independently minted registration ID.

ModelIdentityV1 has the exact fields listed in `contracts-v1.json`. Its `binding` is the exact existing model registration binding (including its existing `requestDigest`, meaning dispatch request digest). HTTP common holder fields still use that name; new fields use `modelRequestDigest` and `inputBodySha256` explicitly. No raw prompt/body/credential appears in Node evidence.

Pins are separate objects, not one overloaded configVersion/configHash:

1. `policyPin`: namespace=model-routing, key=a1-platform-model-policy, configVersion/configHash from AgentModelApproval and its verified policyJson, plus modelPolicyHash.
2. `deploymentPin`: the existing validated pin for namespace=a1-guardian-model, key=deploymentId, including its own configVersion/configHash, ledgerSchemaId/ledgerInstanceId/contextRegistryDigest/providerProfileDigest.

Both snapshots are verified before allocation and frozen into admission identity. Fresh admissions recheck current authority; late reports verify the immutable admitted snapshots and fixed holder/principal, not a fresh model-bootstrap call that will fail after closing or deployment-pin changes.

New evidence canonical function C: recursively sorted ASCII field names, compact JSON, UTF-8 strict, no Unicode normalization, reject duplicate/unknown fields, unpaired surrogates, floats, NaN, negative zero and unsafe integers. Values containing Unicode retain exact UTF-8 bytes. Python uses ensure_ascii=False; TS sorts keys recursively and verifies reserialization equals received bytes. Existing registration canonicalization is not changed.

`modelRequestDigest = SHA256(UTF8('a1-model-request-v1\n') || C(PreparedMetadataV1))`.
PreparedMetadata includes bindingDigest, registrationDigest, both pins, inputBodySha256, providerBodySha256, model, providerProfileDigest, promptCeiling and completionLimit. It excludes generated IDs/sequence, so identical logical prompts may have the same content digest but still receive different guardian request/operation IDs. The final provider body SHA is independently verified at child arming and at final byte ownership.

## 4. Allocation, reservation and immutable sending

1. Validate live lifecycle epoch and snapshots; call prepare_for_run; retain the exact immutable prepared object and final provider bytes. Tokenizer/upper-bound validation sees those exact bytes, not pre-transform controller input.
2. Guardian journal transaction allocates sequence=N, random 32-byte hex requestId and operationId, and complete immutable ModelIdentityV1. Unique dispatch+sequence/requestId/operationId; at most one unresolved request; no sequence reset after restart. Append `allocated` and fsync before emitting allocation proof. No provider child is armed here.
3. Witness constructs allocation evidence from a real committed journal readback. Node verifies the envelope and its durable allocation binding, then runs existing principal/holder/funding/closing checks in its locked writer transaction. Exact retries return reconcile and the original deadline, never a new send authorization.
4. Only a first `action=admit` permits `reserve_prepared`. The guardian persists `reserve_attempted` before calling the sole ledger. Require `status=reserved AND is_new=true`, then read the same ledger back. Any duplicate/cached/unknown/overrun reservation quarantines this invocation; never return cached model output as a new send.
5. Commit `reservation_observed` with the authenticated ledger projection digest. This irreversible fact prohibits later proven_absent, even if a future storage read is missing. A reserve-return success with unreadable readback is local pending, not commit_unknown or invented reserved evidence.
6. Commit one `sending` barrier with identity digest, admission digest and immutable ledger projection digest. Only the process that commits this fresh transition can arm the provider child once. Replay/restart always sees consumed/unknown, not another chance to arm.
7. Fixed send deadline is derived from Node's server duration and the monotonic time before the admit call, taking the minimum of holder/model-policy/wall expiry. Preserve Node's agreed short permit cap (proposed existing <=2,000 ms); no extension for reserve latency, chunks, DNS, TLS, or renew. If preparation/reserve/readback consumes it, fail closed with an unresolved actual reservation.
8. Provider child verifies full identity/profile/body digest/size/operation and current epoch, consumes operation before any business send, and accepts no retry/reconnect/redirect/version fallback. A fresh operation ID cannot retry an unknown request because the dispatch quarantine and unresolved prefix block allocation.

Bridge journal proposed tables: immutable `model_allocations`, append-only `model_events`, permanent `model_dispatch_quarantine`, and one-shot `model_delivery_offers`/append-only receipts. They record only identity, state/evidence digests and delivery challenge metadata. Exact versioned DDL/triggers must reject UPDATE/DELETE/REPLACE/rowid replacement of immutable facts. The sole ledger still owns every reservation, rate and actual charge. No cross-database atomicity is claimed: crashes between journal and ledger steps resolve only to pending/quarantine.

Stop/quarantine latches the lifecycle epoch under the existing short lock, denies all captured provider senders before waiting on SQLite, and separately seals allocations/new ledger reservations. Construction slots and unresolved sends are tracked like wire-v2. No I/O or joins under the lifecycle lock. Failed/late deny ACK is unknown; kernel-accepted bytes may still reach the provider.

## 5. Same-ledger projection and evidence variants

LedgerCallProjectionV1 exact fields are in the companion JSON. Witness uses the existing guardian-opened ModelLedger object under its RLock and held OS broker lease, with one verified SQLite read transaction containing identity, registration, approval, call, seal and revoked-capability reads. It verifies pinned DB inode, ledgerSchemaDigest, ledgerInstanceId, registrationDigest and bindingDigest. A narrow new witness may use the current private verified-connection seam; making that seam public is an explicit integration edit, not a new storage writer.

The projection contains actual `calls` values, actual approval aggregates, and a response byte length/hash check against the real BLOB when settled. It excludes raw response, prompt, bearer/capability hash and issuance secret. `revision` is the exact decimal string used by the ledger and must equal str(binding.revision). Hashes are over versioned canonical projections, not ad-hoc caller booleans.

Four report variants retain Node's vocabulary:

- `settled`: actual call.status=settled; cached BLOB exists, is bounded, hashes correctly, usage/actual cost are valid; projection and delivery-receipt proof both verified. A signature over a declared status without those readbacks is insufficient.
- `reserved_unknown`: actual readable call exists with status reserved, unknown or overrun. Include the exact status and nullable usage/cost/response fields plus actual approval aggregates. This label means an existing unresolved call, NOT an assertion that every original quote is still in reserved_cost. No normalized fake settled state and no inferred refund.
- `commit_unknown`: reserve attempt had an ambiguous outcome, no successful reservation has ever been observed, and durable allocation/sending barriers prove never armed. Projection is null; evidence does not assert absence. This variant is unavailable after sending or any finalize attempt.
- `proven_absent`: explicit irreversible allocation barrier plus the existing `seal_new_reservations_controller` committed/read back for the exact ledger binding, held exclusive broker lease, same-ledger exact call-absent readback, no previous reservation observation, and child never armed plus permanently denied or exited. It permanently consumes/quarantines the dispatch; it is not zero-cost completion.

Any known reservation followed by missing call is an integrity error, never absence. Any database unreadability after a finalize attempt is local `finalize_readback_pending`: report NONE of the four variants, suppress response delivery, retain/quarantine dispatch, and await trustworthy readback. Unknown/overrun remain their actual ledger states. A later trustworthy settled observation can supplement history but never clears an already-latched quarantine.

## 6. Authenticated evidence without a second registration/KMS

Proposed main profile: reuse the existing dispatch-pinned runtime outcome Ed25519 key identity and installed public-key registry. Add a new strict protocol domain `a1-model-evidence-v1`, NOT an execution-outcome token and NOT a model registration receipt. Signing input: ASCII prefix + '.' + unpadded canonical base64url(C(ModelEvidenceV1)); token appends '.' + base64url(64-byte Ed25519 signature).

The Node verifier checks exact protocol/schema/alg/fields, canonical bytes, key type/status/window, registry deploymentId/signerId/kid, computed SPKI fingerprint, and equality to the immutable dispatch principal fingerprint. It returns a runtime-authenticated opaque object (analogous to the existing outcome verifier WeakMap provenance), never accepts a forged TS brand/cast or plain JSON. HTTP service bearer authentication remains independently mandatory in the transaction. A bearer, a projection SHA or registrationDigest alone is never evidence.

Envelope proofId is SHA256(domain + '\n' + canonical envelope body excluding proofId/signature). It binds the complete ModelIdentityV1 digest, event kind/monotonic journal event sequence, actual projection/evidence payload and preceding fact references. Exact proof replay is observation-only; mismatch conflicts. Allocation evidence is not a timeless send grant: Node's current authority transaction and unique first admission determine that separately.

The Python signer adapter accepts only witness-created typed evidence after actual readback, not caller-selected bytes/status. It must use the operator-provisioned signer for the already registered runtime key identity; no auto key generation, new KMS, public-key URL fetch, alternate issuer, or second registration row. Existing execution-outcome verifier is not invoked on this new domain. If the registered key cannot be used under an explicitly reviewed model-evidence domain policy, or custody/registry is unavailable, verifier/signer remains unavailable and guardian-v2 remains refused. A same-host private witness channel is a possible separately reviewed alternative, not an automatic fallback or an assumption about the current distributed topology.

No existing inspected Python source supplies that key custody. This is an implementation/deployment blocker to activation, explicitly not solved by the 52-dependency A1 import success.

## 7. Response possession and controller IPC

Use a distinct model-controller GuardianServer socket and launcher-generated 64-hex model capability, delivered via a second exclusive inherited FD (`guardianModelSessionFd`). Descriptor retains the existing exact {socketPath,serverUid,capability} shape. Model/EXEC capabilities are not interchangeable. Peer UID is fixed independently of request JSON. Status is observation-only and never returns cached response bytes.

`execute` model-invoke params: exact {kind:'model_invoke', capability, runId, revision, dispatchRequestDigest, clientInvocationId, bodyBase64}. The clientInvocationId is a low-privilege deduplication hint only; the guardian owns requestId/operationId/sequence. Replaying an invocation may return pending/reconcile without body, never repeat provider work or deliver the response again. Body <=24,000 bytes, canonical base64, one in-flight model invocation per bound controller session.

After actual settled ledger readback, guardian persists a one-shot `delivery_offer` before attempting the response write. It returns an offer with exact request identity digest/IDs/sequence, responseSha256, bodyBase64, and a fresh 32-byte deliveryNonce. Response <=24,000 bytes, so the complete envelope remains below the existing IPC frame cap. This is not yet the LLM adapter's completed return value.

Controller validates and durably records receipt metadata, computes:
`receiptDigest = SHA256(UTF8('a1-model-delivery-v1\0') || ASCII(identityDigest) || rawNonce32 || rawResponseBytes)`.
Then `execute` model-delivery-ack params are exactly {kind:'model_delivery_ack', capability, runId, revision, dispatchRequestDigest, requestId, operationId, sequence, responseSha256, deliveryNonce, receiptDigest}. The nonce/challenge requires possession of the offered bytes, not merely copying the advertised response hash. This is authenticated receiver possession/receipt, not proof of human understanding or A1 semantic consumption.

Guardian compares the challenge against the exact ledger-verified response, commits a durable delivered fact, rereads settled ledger + journal proof, and submits Node `settled` report with both ledger and delivery evidence. Only after Node accepts/idempotently acknowledges that exact report does the guardian ACK the delivery receipt; only then does the LLM adapter release the parsed model result to A1. Thus sequencing is finalize → actual readback → one-time offer → authenticated possession ACK → durable readback → Node report; no next model allocation is admitted in the delivery gap.

A lost offer has no replay path: quarantine/pending. A repeated identical receipt ACK may complete observation/report reconciliation without returning raw response or sending provider bytes. Conflicting ACK/nonce/hash/identity fails permanently. If Node report ACK is lost, retry only the exact report/receipt ACK; never provider send or response offer. Prior request's actual settled projection and delivered/no-resend barrier must be verified again before accepting the next allocation, not inferred solely from a Node settled bit.

## 8. Provider final-write gate

The current fixed provider is ModelBroker.UPSTREAM and its existing provider_profile_digest, not caller input. Reuse prepare/response validation, never urllib default transport or complete_prepared as the v2 sender. TLS certificate/hostname validation remains mandatory; no environment proxy, redirect, endpoint override, retries, connection pooling across requests, or fallback provider.

Design the restricted sender with TLS MemoryBIO: SSL framing/encryption and any parsing occur outside the terminal gate; every resulting bounded nonblocking raw socket.send is serialized with permanent deny and immutable operation/holder/epoch/deadline checks. Merely gating SSLSocket.send is insufficient evidence that internal TLS buffering cannot emit later bytes. DNS/connect/handshake readiness waits and file/secret reads stay outside the gate. Separate pre-business handshake authority, if used, must send no HTTP Authorization/body and cannot extend the Node operation deadline; this sub-contract requires explicit sender review. A conservative first implementation may require all handshake/application bytes to finish within the same permit and return unknown on expiry.

All application HTTP headers (including provider credential) and prepared body bytes are owned by one operation and the fixed final gate. If response-side TLS handling requires an outbound write after the permit expires, deny it and retain unknown rather than silently expanding authority. Response reading has its own bounded operation timeout but grants no write extension. Validate headers, body size/JSON/model/usage/secret exclusion before finalize_prepared. On any partial send/reset/timeout, no reconnect/retry; deny child and retain actual unresolved reservation.

## 9. Acceptance before removing the guard

- Cross-language canonical vectors for both pin namespaces, registrationDigest/bindingDigest, all evidence domains, UTF-8, integer boundaries, unknown fields, duplicated keys, token domain confusion and registry fingerprint substitution.
- Actual temporary ModelLedger guardian DB with held broker lease: successful reserve/readback/finalize/readback; commit error; missing/replaced DB/inode/schema/registration; absence after observed reservation; revoked/closed binding; finalize succeeded then reader fails; usage-overrun and cost-overrun projections retain true values. Assert no second ledger, no fabricated settlement, no wallet changes.
- Real bridge journal crash barriers at every boundary: allocated, admit lost/reconcile, reserve before/after commit, readback before sending, sending committed before child arm, partial provider write, finalize/readback gap, delivery offer/ACK/report gap. Restart never resends or resets sequence/quarantine.
- Real Linux spawned sender + fake TLS provider: valid certificate/hostname fixture, full socket buffer then deny, every application partial boundary, permit vs holder/wall expiry, late renew, TLS WANT_READ/WANT_WRITE, malformed/truncated response, reset and response lost. Log gate ACK ordering and kernel-accepted bytes; fake provider tests are not real provider billing acceptance.
- Private UID/FD IPC tests: wrong peer, swapped EXEC/model cap, descriptor tampering, body bounds, reused/conflicting invocation IDs, challenge ACK without full bytes, partial offer, lost receipt ACK, restart, no recover_result response replay. Actual A1 source runs against the mandatory IPC-backed LLM adapter; forbidden legacy complete functions/network fallback replaced with traps.
- Node/guardian end-to-end fixture: genuine configured evidence signer + real verifier, fixed runtime principal, full allocation identity, first admit only, same-ledger projection, delivered previous request, late report after closing/current pin change, unknown permanent quarantine, funding/closing races, and no next sequence while report is pending. Synthetic verifier tests alone cannot activate production.
- Production gates remain signer/credential custody, deployed distinct roles and fixed provider egress/TLS, shared closing model high-water obligations, independent lifecycle/reconciliation, and actual provider acceptance. Neither dependency installation nor existing Docker wire tests substitutes for these.

## 10. Decisions requested from joint review

1. Approve reusing the existing registered runtime Ed25519 key identity under the new strictly separated evidence domain, with no new registry/KMS and fail-closed unavailable signer. Confirm the actual signer-custody adapter destination; code presently has only the public verification contract.
2. Confirm Node `reserved_unknown` accepts exact ledger statuses reserved/unknown/overrun plus their true aggregate projections, with permanent quarantine. Do not equate the name with an unchanged monetary hold.
3. Confirm `settled` report requires the durable delivery possession ACK described above, and next admission verifies prior settled readback plus delivered/no-resend facts. A lost-offer request remains unresolved rather than inventing a fifth report variant or reopening delivery.
4. Agree exact identity/projection/envelope fields in contracts-v1.json before Node service/parser integration. Keep shared edits serialized by the main owner.


### Joint-review dispute: settlement facts versus delivery progress

The parent identified a substantive alternative to section 7/decision 3: after authoritative finalize/readback proves the ledger is settled, report those actual billing facts even if the controller never acknowledges delivery. Keep delivery as an independent journal projection; next-sequence admission still requires delivered/no-resend facts and remains blocked after a lost offer. Settled must never imply task completion or response consumption. This avoids indefinitely withholding confirmed usage and requires no fifth billing variant.

This alternative is technically feasible within the same evidence envelope and four report variants: a settled projection can carry delivery progress separately, while the verifier validates billing and delivery predicates independently. However, the current draft's settled-facts contract requires delivery ACK and therefore is NOT yet a frozen implementation decision. Joint review must select and consistently update both Node and Python contracts, including closing reconciliation, before implementation. No billing proof is canceled or added by this note. The earlier ACK-before-settled ordering is a disputed proposal, not an accepted requirement.
