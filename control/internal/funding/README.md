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
