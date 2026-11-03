# BioAgent / 智生云算 funding isolation — first review candidate

This is not installed or production-approved. The baseline is the 44-file Go
control subtree pinned in the repository-root `source-baseline.json`.

## Operator/runtime separation

`cmd/funding-admin` is the only installer/fence/snapshot writer. `install`
requires explicit `--ack-offline-install`; `fence` requires persisted `--user`,
64-hex `--fence-id`, and `--ack-irreversible`. It uses the operator's existing
DATABASE_URL, never the broad HTTP service token. No command has been run
against any database in this work. No credentials, role permissions or ACLs
have been changed. `serve` no longer calls migrations automatically.

The separate DBA/operator must review installer ownership and grant only the
runtime privileges needed to SELECT immutable snapshots/scopes, INSERT/UPDATE
operation observations and EXECUTE ensure_scope. Runtime must not own protected
tables/functions/schema, have TRUNCATE, schema CREATE, owner membership/SET ROLE,
superuser/replication/BYPASSRLS/CREATEROLE privileges, or execute unreviewed
security-definer functions. Readiness checks the declared current and legacy
roles from server-owned BIOAGENT_FUNDING_WRITER_ROLES. It rejects missing
inventory and an elevated session_user hidden behind SET ROLE. It cannot prove
that this deployment inventory includes every historical credential: actual
deployment/role inventory and old-binary drain remain separate acceptance.

Fenced accounts cannot mutate wallet, bill, ledger, jobs or confirms, including
credit/adjust/refund/close. The ALWAYS trigger covers old SQL writers that never
call the new helper. No unfreeze or automatic settlement exists. A deadlocked
legacy wallet-first transaction is an error, never an automatic retry or proof
that no external send happened. Missing scope/unknown state is denied by the
trigger; only ensure_scope may establish a row after locking the persisted user.

## Snapshot wire

Only GET routes exist over HTTP:

- `/v1/internal/funding-scopes/{user}/snapshots/{snapshot}`
- `/v1/internal/funding-scopes/{user}/snapshots/{snapshot}/{section}?after=0`

An operator first commits an irreversible fence, then separately creates the
snapshot under repeatable-read and the account lock. Pages contain only
materialized immutable rows. Metadata binds user, fence ID, snapshot ID,
database transaction snapshot, section counts and SHA256. Numbers in item JSON
are strings, including int64 money; section counts and cursors are decimal
strings. Section digest is SHA256 of UTF-8
`bioagent-funding-section-v1\nSECTION\n`, then for each canonical payload in
ordinal order, UTF-8 byte length in decimal, `:`, payload, `\n`. Canonical payload
is Go encoding/json of decoded row objects with every json.Number converted to
its exact string; object keys are ordered by encoding/json. No float decode.

Sections are identity (no password), wallet, all bills, complete ledger with
ref_id, all jobs, confirms and operations. There is no source LIMIT/window.
`complete` means transactionally materialized, not accepted. Structural
lineage/conservation discrepancies remain explicit; historical opening money
without ledger evidence is unproven. `historicalDrainRequired=true`,
`balanceOriginVerified=false`, and `productionAccepted=false` are deliberately
retained. Node must not activate merely on a complete or empty snapshot. A new
local wallet balance is never copied from the Go snapshot as a credit.

## External calls

Submit/poll/cancel acquire the account lock and durably commit a sending
operation before the adapter call. No SQL lock spans that call. A fence may
commit between sending admission and the actual network send; ACK does not
recall it. Response loss leaves an obligation and never automatically forfeits
zero. Late result observation may be recorded under the scope lock after fence,
but cannot mutate frozen money/jobs. A submit observation is not terminal or
cleanup proof. Historical operations absent from the journal remain unknown.

## Validation boundary

Seven pure unit tests exercise exact decimal encoding, empty/foreign capability
denial, unexplained balances, oldest outstanding freezes beyond recent windows,
observed sends, overflow and schema manifest coverage. They are not PostgreSQL
transaction evidence.

`isolation_postgres_test.go` is a real PostgreSQL suite prepared for Tianhe. It
requires an explicitly declared disposable cluster, a fresh loopback database
named `bioagent_funding_test_*`, and separate runtime/legacy login roles created
only in that owned test cluster. It checks fence/write ordering, entrypoint and
direct old-SQL denial, immutable state, >100-row pages, foreign snapshot access,
and late observed sends. It has NOT been executed locally. Test role setup is
not an installer and must never be run on a production/shared cluster.

Existing PostgreSQL billing/confirm regression fixtures predate the mandatory
isolation schema and role requirements. Their full privileged fixture migration
and execution remain a regression gate; compilation is not a pass of those
tests. Initial source review, schema/privilege review, real PG races, real
deployment role inventory, historical drain and valid balance origin remain
required before this candidate can support any production funding activation.

## v2 review corrections

Readiness additionally rejects every reachable owner of public/funding functions,
including the five authority functions, and transitive server program/file roles.
Explicit EXECUTE grants on server file/import/export functions and privileged
server parameter grants also deny readiness. These catalog queries still need
real PostgreSQL execution under the deployment version; source checks and unit
tests do not prove actual role isolation.

Snapshot begins with SET LOCAL row_security = off. A policy that would filter
rows must cause an error instead of a silently incomplete materialization.
Ledger validation replays from a proven zero opening balance, checks every
available/frozen balance and final wallet, and matches settle/forfeit to the bill
terminal status and charged/refunded amount. Missing, equal or decreasing ledger
timestamps cannot establish ordering: random IDs do not break ties as financial
sequence evidence. Such histories remain discrepancies requiring reconciliation.
NoOpenFunding retains all prior open-operation and lineage requirements.

The two independent reviewer counterexamples now have explicit rejection
assertions. Valid sequential settle and forfeit histories are also tested so
blanket denial cannot make these regressions pass. PostgreSQL role-owner and
transitive server-role cases are prepared only, not locally executed.

## v3 implicit database-owner denial

Readiness rejects any reachable identity equal to the current database's datdba.
This covers implicit pg_database_owner membership, which pg_auth_members does
not enumerate. A prepared disposable PostgreSQL case keeps schemas/tables under
an independent installer, assigns an authority function to pg_database_owner,
and verifies the database-owner writer is refused. It has not run locally.

## v4 real-PostgreSQL correction and legacy harness

Tianhe job 7282836 reached all nine privilege subtests but failed Observe with
PostgreSQL `permission denied for table scopes`: SELECT FOR UPDATE requires
UPDATE privilege that runtime intentionally lacks. Observe now acquires the
same lock through audited ensure_scope, which may return fenced; it records
only an already-sending operation result. No scopes privilege, money/job guard,
installer, production config or migration behavior is relaxed. The real PG test
checks readiness separately, confirms UPDATE-scopes remains absent, checks the
old direct lock is refused, and then verifies late observation, duplicate denial,
and continued send/credit denial.

Legacy billing/jobs/auth fixtures now call internal/testfunding. This test-only
helper requires BIOAGENT_ISOLATED_PG_CLUSTER=1 and a loopback database URL named
bioagent_funding_test_* or bioagent_wb4r_*. It creates a fresh database per test,
explicitly installs baseline/funding schemas as operator, creates separate
restricted runtime/legacy LOGIN roles, verifies readiness, and returns only the
runtime pool. Whole-database teardown preserves immutable scope identities.
No configured database means skip; a configured unreachable/unsafe DB fails.
Auth no longer falls back to DATABASE_URL or a development database. Existing
financial assertions remain intact. PostgreSQL execution of this adapted harness
is still required; the v3 failed run is retained as evidence, not a pass.

For the isolated Tianhe gate, set BIOAGENT_ISOLATED_PG_CLUSTER=1 for all binaries,
BIOAGENT_FUNDING_TEST_DATABASE_URL to a fresh funding test DB for funding.test,
and both BIOGENIUS_GO_TEST_DATABASE_URL and WB4R_TEST_DATABASE_URL to the dedicated
loopback bootstrap test DB for billing/jobs/auth. Run all legacy tests, including
TestFreezeAmountPlanConfirmNoGhostBill and the ordinary wallet/auth/job cases.
Each fixture creates its own child database; no production/shared cluster is
permitted. A full run must check unexpected skips, not just executable exit code.

## v5 failed-job compatibility and destination guard

CreateAndStart preserves the failed job for typed insufficient balance in the
same accepting account transaction. FreezeAmount's zero-row conditional UPDATE
has created no bill/ledger; this branch commits only the failed job and returns
the original balance error. It never admits or submits an operation. The original
job test now additionally checks actual adapter calls=0, persisted owner/status,
no started timestamp or bill, and zero bill/ledger/operation rows. Other errors
still roll the transaction back; no separate unfenced writer exists.

Both PostgreSQL fixtures share internal/testpgconfig. It requires an explicit
literal loopback IP, port, URI username and approved DB prefix. Only sslmode
(disable/require/verify-full) and bounded connect_timeout are allowed; duplicate
options, all identity/service/credential query overrides, and any nonempty PG*
environment variable are refused. ParseConfig is called once, its effective
host/port/database/user/password and every fallback are checked, and connections
use only that config via NewWithConfig. Only the child DB name and runtime
credentials generated by the owned fixture are subsequently substituted.

Before any DDL, read-only Verify checks the connected server's system identifier,
data directory, network address/port, database and user. The isolated runner must
export BIOAGENT_TEST_PG_SYSTEM_IDENTIFIER from pg_controldata on its own initialized
PGDATA and BIOAGENT_TEST_PG_DATA_DIRECTORY as that absolute directory. Do not derive
these expected values by querying an unverified candidate URL. Preserve the
actual PG environment names (never passwords), owned PG process/data path, socket
listener and bootstrap evidence in the next Tianhe job. Missing expectations fail
before DDL. Each test helper drops only its own crypto-generated child DB/roles;
the original configured bootstrap database is retained.

v4 Tianhe job 7282849 passed funding/billing/auth but failed the retained
TestInsufficientBalanceNoSubmit assertion. v5 has only local no-network light
validation so far; a new complete real PG gate and independent review are still
required. Neither the previous partial pass nor the new pure guard tests are
production isolation/activation evidence.

## v6 newly issued never-send provenance (review candidate)

Only a newly generated `fi_never_` + cryptographic UUID job can receive proof.
The SECURITY DEFINER create_insufficient_job takes complete normalized resource
and quote fields, not a historical job/proof ID. Under the same accepting scope
lock it locks the wallet, independently evaluates the existing job-create float8
estimate in the Go evaluation order, compares the Go amount, and rejects invalid,
overflowing, nonfinite, disagreeing or sufficient-balance requests. It inserts
failed job + immutable never_sent_jobs record in one transaction. No bill, ledger
or operation is issued. Runtime has SELECT on proofs and EXECUTE on the constructor;
no proof DML/ownership is permitted. The ordinary insufficient-balance assertion
remains, including persisted failure, no Submit and unchanged wallet.

Canonical readiness now covers seven function bodies/signatures/language/search
paths, the proof immutable trigger, exact proof columns and primary key. Existing
role checks reject reachable function owners and mutation privileges on proofs.
This is an explicit fresh installer schema, not an online migration of v5.1.
No production credentials, ACL, money, database or deployment were changed.

References and job creation use the same transaction advisory key:
hashtextextended(job ID, 378). The order is own account scope, then job key; a
reference never locks the referenced owner's account scope. For fi_never_ IDs,
bill/ledger/admission references ALWAYS reject after acquiring the key, including
when a REPEATABLE READ snapshot cannot see the uncommitted/just-committed row.
The protected namespace has no missing-Go-job legacy fallback. Certified job
mutations reject, and the global correlation query independently checks for any
related bill, ledger or operation across owners. Existing external job IDs retain
the legacy path; an existing Go job must match its referenced owner.

Snapshot adds a materialized `neverSent` section. Its exception is exact and
narrow: unique proof, matching user and Go scopeGeneration, fixed reason, full
job JSON and canonical request, recomputed need, insufficient observed balance,
failed/no-external/no-start/no-bill shape, matching timestamps and global clear
backing. Missing/forged/old/conflicting records remain inconsistent. ScopeGeneration
is the Go scope's immutable generation, not a Node funding epoch. Historical drain,
legitimate replacement balance origin and production activation remain unproven.
HistoricalDrainRequired remains true and productionAccepted false.

Local validation: seven packages compile, pure snapshot/guard tests pass. Prepared
real PG tests include new failed job -> fence -> consistent snapshot, legacy failed
job remains blocked, direct proof/job mutation denied, no subsequent bill/admission,
Go/PG estimator vectors and atomic rollback. Cross-owner bill/admit/ledger tests
run at READ COMMITTED and REPEATABLE READ, establish the old snapshot, verify an
actual ungranted advisory lock through pg_locks, commit the constructor, and require
rejection. These real PostgreSQL tests have NOT run in this candidate. Independent
review and the existing guarded Tianhe full gate are required before publication.
