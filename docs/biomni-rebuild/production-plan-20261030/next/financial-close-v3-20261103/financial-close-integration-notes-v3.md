# Financial close v3 — revised candidate, not production activation

Base remains `fb4f77a0d48b56765ab9bed02caceaa4363a9549`. v1/v2 patch artifacts remain unchanged. This note supersedes the authority-reader/permit and started-grant coverage portions of `financial-close-integration-notes.md`; other deployment blockers and model-inventory contracts still apply.

## Current authority must be read again, not retained as a snapshot

`FinancialCloseAuthorityReader.readCurrent(tx)` is a server-composition dependency. Every call must obtain the CURRENT close-witness and execution-outcome registries from the deployment-owned live local configuration source or the supplied SQL transaction. It must follow registry-object replacement, not merely mutations of a previously captured Map. A fixed old Map wrapped in a function is not a valid implementation. Never construct this dependency from HTTP/request input, token contents, or a request's earlier verification keys. No production implementation is installed here; `unavailableFinancialCloseAuthorities` rejects by default.

The reader is local: no external registry/backing RPC inside the writer transaction. Independent durable witness backing is still read outside the transaction. If authoritative local current configuration is unavailable, preserve pending rather than reusing a snapshot.

Verification brands no longer retain any registry. Inside the existing writer transaction, the producer calls `readCurrent(tx)`, THEN samples the fresh clock while checking current signer capability, source/generation binding, raw SPKI DER fingerprint, signature and validity windows. The same current-authority read happens again at every permit consumption, including after awaiting the intent preparation. Both complete replacement of a registry object and expiry during the reader await are covered by negative tests.

Updated signatures:

- `recordFinancialCloseWitness(db, verified, authorities)`
- `validateFinancialCloseProof(tx, runId, verified, modelAdapter, authorities)`
- `finalizeFinancialClose(db, runId, verified, prepare, modelAdapter, authorities)`
- `pumpFinancialCloseOutbox(db, operation, initialVerificationRegistry, backing, now, authorities)`
- `await requireFinancialClosePermit(tx, permit, runId, proofDigest)`

The initial verification registry supplied to the outbox/backing verification authenticates that observation only. It is never treated as CURRENT authorization for financial commit. A Map passed where an authority reader is required is rejected. The server must supply the same trusted live configuration service to recording, finalization and wallet consumption.

Apply **`financial-close-shared-seam-v3.patch`**, using `git apply --unidiff-zero`, instead of the previous seam. Its two permit checks now require `await`. Forgetting the await would discard authorization failures; the isolated verification copy applies the actual async seam patch and executes the tests against it. Existing shared source paths in the main candidate were not edited.

## Started-grant coverage precedes all outcome-based terminal transitions

Before using any terminal outcome, the producer enumerates ALL grants in the run. Every claimed/unknown grant, and every grant containing any execution/instance/nonce/epoch/lease identity, must match exactly one immutable dispatch binding by revision and dispatch. Run/user/project/content identity and executionId/instance/startNonce/epoch must match field-for-field. Missing or mismatched legacy binding remains pending. A different dispatch's valid completed outcome cannot authorize those grants.

Only after coverage succeeds are all immutable dispatch bindings' signed terminal outcomes verified and the aggregate terminal state derived. The terminal CAS and immutable transition audit remain in the same rollback-capable transaction.

The independent prestart-failure exception is separately checked: existing run status must already be failed, the existing immutable prestart fence must match run/user/project/protocol/reason and inventory digest, and its complete grant/dispatch identity sets must match the current frozen sets. This exception can determine failure, never completion, and DOES NOT bypass started-grant binding coverage. All financial witnesses remain mandatory.

## Validation and remaining limits

`node .financial-test-tools/node_modules/tsx/dist/cli.mjs --test tests/runtime-financial-close.test.ts`

Twenty tests pass in the main candidate; twenty also pass in the isolated copy with the actual v3 shared seam applied. New cases include complete CURRENT registry object replacement for close and execution-outcome keys, replacement after final prepare await with rollback, real awaited reader delay crossing close/outcome key expiry, old Map rejection, an additional unknown orphan/mismatched grant beside a valid completed dispatch, and real prestart-fence coverage without an orphan exemption.

These are local synthetic authority fixtures, not production issuer/daemon/provider/funding evidence. Production current-authority reader, journal-backed signers/backing, final Node/guardian model inventory adapter, approved tariff entry wiring, wallet/worker integration and legacy reconciliation remain unavailable and fail closed. No production/payment calls, deployments, wallet assertion changes, or modifications of the original 802 assertion were performed. v3 requires independent review before integration.
