# v6 minimal design — under review, no implementation authorization

Baseline: frozen v5 checkpoint 3C9A48068D7C5AA560243673E3D9FEF6834363DCC416BF62F2BD2ABFCA2BE4D0. No v5 edits. This addresses only newly created insufficient-balance jobs that lack a bill; it does not certify historical failed jobs, old binary drain, account-wide zero effects, legitimate balance origin or Node epoch activation.

## Authority and atomic boundary

Add an operator-installed `bioagent_funding.never_sent_jobs` table. Runtime and legacy roles receive SELECT only; no INSERT/UPDATE/DELETE/TRUNCATE or ownership. An ALWAYS immutable trigger rejects UPDATE/DELETE. Existing role readiness additionally checks table mutation privileges and the new authority function owner/membership; its complete body, fixed pg_catalog search_path, signature and triggers enter the canonical readiness manifest. No automatic migration or runtime ACL modification.

Add one SECURITY DEFINER `create_insufficient_job` function with schema-qualified references. It accepts user and complete typed request fields, NOT an existing job ID or caller-chosen proof ID. It locks the existing accepting scope first, then wallet. The function generates a fresh cryptographic job ID in PostgreSQL, rejects any collision, and creates the failed job and proof atomically. No visible queued predecessor exists. If any validation or insertion fails, both rows roll back. There is no API to certify an already existing job, even one created earlier in the caller transaction.

The normal Go CreateAndStart flow retains funding.Begin and capacity validation. Under that same account lock it reads wallet balance before creating the queued job. If insufficient, it calls the new function, commits the returned failed job/proof and returns the original BalanceError. Sufficient funds continue through the existing queued/freeze/admit path. The definer independently rereads the wallet and validates insufficiency, so the Go branch alone is never authority.

## Required amount and request identity

The function constructs a canonical JSONB request from typed pipeline ID, CPUs, memory, time, pipeline price and token estimate. Positive resource values, nonnegative quotes, bounded integer conversion and a nonempty pipeline ID are required. It recomputes the EXISTING job-create estimate, not ConfirmFrozenFen:

ceil(((float8(pipelinePrice) + (float8(5) * float8(cpus) * (float8(timeSec) / float8(3600)))) + float8(tokenEstimate)) * float8(1.3)).

Preserve that evaluation order and compare its result to the Go FrozenFen result. Reject overflow, nonfinite values, negative amounts or disagreement; never silently change the billing formula. Real Go/PostgreSQL vectors must cover rounding boundaries. The caller cannot choose an arbitrary high need to manufacture an insufficient-balance certificate.

Proof columns bind protocol version, database-generated job ID, persisted user ID, scope generation, fixed reason insufficient_balance, canonical request, required amount, observed available/frozen balances and creation time. A canonical request hash may be computed by PostgreSQL from its own canonical bytes, never accepted from the caller. Go scope generation is currently immutable 1; call it scopeGeneration, NOT a Node funding epoch. A claim requiring an actual Node funding epoch remains out of scope and fail-closed until a real mapping exists.

## Prevent post-certification sends or financial links

The proof is permanent. public.jobs guard refuses UPDATE/DELETE of certified jobs, including owner/status/external ID/resources/bill linkage. task_bills guard rejects INSERT/UPDATE linking any certified job ID, independent of caller owner. operation_guard rejects all admissions for certified job IDs; its existing immutable identity rule prevents retargeting an old operation. Ledger guard rejects direct proof-job references; a bill linkage cannot be introduced because task_bills rejects it. The constructor checks global absence of any existing bill, operation or conflicting ledger reference for its generated ID before issuing proof. No money ledger is created by certification.

This proves the controlled newly created job did not enter the journaled send path. It does NOT make statements about untracked external sends by historical binaries. HistoricalDrainRequired remains true.

## Snapshot exception and backing

Materialize the new proof section under the same repeatable-read account lock and row_security=off, with counts/digest as existing sections. Narrowly exempt a failed/no-bill job from missing-bill discrepancy ONLY when there is exactly one immutable proof matching owner, job ID, current scope generation, fixed reason, all request/job fields, failed status, empty external ID, nil started_at/bill_id and expected ended_at; independent estimate recomputation and observed available < required must match.

Require no related bills, ledger references or admissions, including cross-owner/conflicting metadata. SQL materialization must perform global correlation checks where a scoped list alone cannot exclude a foreign-owner conflict. A proof is backing only after canonical schema/role readiness succeeds. Missing, duplicate, forged, wrong-owner, wrong-generation, altered-request or after-admission data stays inconsistent. Never broadly exempt failed/no-bill jobs. Keep every existing noOpenFunding check and all historical/balance-origin disclaimers.

## Ownership and verification

Only a new isolated v6 copy after root/reviewer approval. Planned Go-owned edits: funding schema/readiness/transaction/snapshot/read sections; new constructor wrapper; jobs CreateAndStart; test-only role grants and PG tests. No Node/Python, v5, production DB, ACL or publication edits.

Real isolated PG tests: legitimate ledger-backed credit -> insufficient request -> persisted failed job/proof -> fence -> snapshot consistent/noOpenFunding, while historicalDrainRequired remains true and productionAccepted false. Negative cases: direct runtime proof INSERT/UPDATE/DELETE; existing/historical job cannot be certified; wrong owner/generation/request; missing proof; existing admission/bill or attempt to add one after certification; external ID/status mutation; fence winning before constructor; transaction rollback leaves neither job nor proof. Preserve original failed-job, wallet conservation and adapter calls=0 assertions. Add Go/PG estimator boundary vectors and snapshot pure adversarial fixtures. Never use an arbitrary privileged INSERT as positive proof.

## Status

Reviewer preliminarily agrees fresh-failed-only issuance is stronger than retroactive queued-job certification, and requires independent amount computation. Full design awaits reviewer and root approval. No implementation changes made. Current higher-priority Python issue takes precedence; this task is retained for later continuation.
