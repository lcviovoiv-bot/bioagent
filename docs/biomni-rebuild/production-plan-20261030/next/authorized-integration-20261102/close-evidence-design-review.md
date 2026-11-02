# A1 v2 causal close evidence — draft for independent review

Status: proposed, not approved for implementation or production. Candidate transport f4409cc6195ac201048aed4c8700eb27eda8478a. Preserve the existing positive refund, once-only settlement and terminal CAS assertions. No production wallet or role changes.

## Observed gap
RuntimeBillingCloseIntent consumes close evidence but only runtime-never-started-cancel writes it, and that writer deliberately accepts only a pristine queued cancellation. For A1 remote execution, AgentRun.startedAt is set during worker claim, but runtime provenance is not marked started before adapter preflight (worker.ts 119–121 excludes A1Remote); reviewed/native paths differ. These two started concepts must not be conflated. Therefore local validation errors, failed model registration, raw HTTP503, callback counts or an absent Docker container cannot safely be generalized into that queued-cancellation proof. Existing 4 financial CI failures must remain open until a causal producer is implemented and tested.

## Required pre-dispatch failure path
1. Enroll only newly created v2 runs under a verified account-wide funding epoch. Historical/legacy/in-flight runs are not inferred pristine. Production funding isolation remains prerequisite.
2. Introduce immutable attempt-bound phase evidence before any external side effect. Every A1-side external path, including broker registration, input upload, worker submission and model/provider calls, must obtain a durable admitted record before sending. Record attempted/unknown even if no response arrives. A no-effects proof cannot rely solely on the later worker dispatch grant being absent.
3. Pure preflight validation may fail before opening the effects gate. Under the same run writer transaction, require exact worker lease/attempt, revision-set digest, funding origin/freeze, pristine v2 phase, no admitted/unknown operations, and permanently close the dispatch/effects gate. Expired or competing attempts cannot produce evidence.
4. Persist a distinct immutable preflight-failure proof and zero-charge close intent in that transaction. Bind run/job/bill/account/revision/funding/attempt and exact phase; do not reuse queued_cancel_before_any_claim for a claimed worker.
5. Final consumer revalidates proof/funding and uses existing once-only close CAS. Concurrent prepare/dispatch/cancel/retry must allow exactly one branch. Missing schema, gate coverage, funding isolation or unknown side effects retains funds pending reconciliation.

## Required started terminal path
0. First acquire the same run writer transaction and persist an irreversible closing/seal barrier. All new grant/exec/model reservations must consult it. Capture the complete admission high-water and holder/generation binding before reading cleanup or usage. Acknowledge deny separately; already admitted/sending operations remain obligations and may complete late.
1. Authenticated guardian evidence binds current dispatch/holder/generations/request/approved-policy digests, exact daemon/container, all admitted exec slots and model request IDs. No raw cleanupVerified boolean or unauthenticated HTTP status authorizes terminal state.
2. Complete cleanup evidence proves payload/sender cannot continue, exec admissions are reconciled, and provider request ledger has no unresolved reservation. Revocation acknowledgement alone is not cancellation of an already sent provider request. Unknown operations retain obligations until authoritative reconciliation.
3. Seal output custody manifests (name/size/hash, input provenance) and complete model usage/rate snapshot. Compute actual CNY integer amount from explicit trusted priced usage, not model text or an arbitrary caller amount. Empty or missing usage is not zero usage.
4. After actual drain and provider reconciliation, the same Node writer transaction revalidates the previously committed seal, unchanged admission high-water/generations, no active or unknown obligations, and current funding/backing. It then persists immutable terminal/amount/cleanup proof, changes run outcome and prepares billing close intent. Authority was sealed before collecting evidence, not only at this final step. Remote close timeouts remain unknown with idempotency key; no duplicate refund/settle on retry.
5. Extend the monitor to return a completed result only from this persisted verified terminal record. Existing Promise<never> is deliberately incomplete and must not be bypassed by a legacy result fallback.

## Required adversarial tests
- A cancelled/expired/concurrent worker cannot produce zero-cost proof after any side-effect admission.
- Registration/upload send followed by disconnect is never treated as no effects.
- Revocation races with dispatch, frame write, model reservation and close.
- Exact proof replay idempotent; altered holder/revision/container/amount/custody rejected.
- Cleanup/usage missing or unknown retains frozen funds; valid no-effect failure refunds once.
- Valid completed/failed/cancelled evidence settles once under concurrent polls; recovery after each commit boundary preserves the same outcome.
- Run the existing positive 4 financial cases with real authority and trusted causal evidence, not weakened expected values.

Implementation must await independent security review; Go account fencing, v2 model admission and real cleanup/usage evidence are cross-component prerequisites. This document does not assert these features exist.

## Independent review constraints (required before implementation)
- Split phase/enrollment and effect admission into runtime-execution-phase.ts (+ explicit SQL); pure refusal producer into runtime-preflight-close-proof.ts; reconciled terminal producer into runtime-terminal-close-proof.ts; charge formulas and immutable meter/rate backing into runtime-charge-source.ts. Worker and monitor call producers/read persisted verified records only.
- Current runtime-billing-close-intent validates backing specially only for never_started_cancel; other reasons currently get digest-shape checks. New production producers require an explicit proofKind allowlist and re-reading trusted backing in the consumer. Unknown reasons must be rejected; a 64-hex string is not evidence.
- Add immutable/no-replace/no-delete evidence constraints and immutable intent payload with monotonic state transitions. Verify schema at runtime; explicit installation only.
- Rate source, currency CNY, price version, measurement unit, exact integer formula and rounding rule must be frozen and independently tied to actual meter receipts. Do not invent zero or estimate actual usage from wall-clock alone.
- A pure-preflight slice may proceed independently only after all effects gates are covered for newly enrolled v2 attempts. It does not satisfy reviewed-v1 positive cleanup/refund cases; preserve those tests and implement their own trusted proof path.

- Reuse approved src/lib/money.ts tariff semantics and constants; do not change rates (including existing core-hour prices), fixed-fee earning rules or invent currency conversion. External USD-to-CNY display keeps numeric prices as instructed.
- Bind the precise approved meter (occupied wall time times vCPU versus measured CPU usage) to its tariff. Plan time ceilings/frozen amounts are not actual usage. Do not use Math.min to hide an overrun; fail closed and reconcile the discrepancy.
- Current model payer=platform: provider cost accounting is not automatically a user charge. Only approved user-facing charge components enter actualFen. Persist actual provider usage/rate audit separately; an absent ledger is not zero usage. Approved no-model execution requires policy-bound not_applicable evidence.
- A controlled reconciler may consume sealed actual evidence after worker expiry without reviving that lease. A live exact worker lease is required for initial pure-preflight refusal proof.
