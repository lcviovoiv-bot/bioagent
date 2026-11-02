# PostgreSQL payment arbitration companion (draft, offline only)

This is a companion to the exact exported #411 candidate, recorded in
`D:/BioAgent-control-payment-v2-20261102/PUBLISHED.json` as remote head
`478cae761ca37ff57f529f1c293710bc11d40f03`. The two files to which the Go patch
applies matched that record's Git blob IDs: payment_v2.go `ea92af3ea4fd3d6d86bc9982bef04b70a7dcb8db`
and payment_v2_handler.go `58fe4b814e10a0b504144be7d034243c05a0ef3d`.
The overlay is not applied to #411 or to a deployed service by this PR.
`registry.sql` is not an automatic migration and must not be applied to a live
or shared database. Live gates remain false.

The migration adds a separately owned `payment_arb` schema. It installs a
BEFORE INSERT trigger on the #411 `public.payment_receipts_v2` table. For new
v2 writes the trigger checks closed-by-default historical and merchant-scope
barriers, locks the existing authority epoch and claims the canonical
(provider, mode, merchant, transaction) identity. The registry insert is part of
the *same PostgreSQL transaction* as the receipt, wallet and ledger writes; a
later rollback rolls back the claim. A historical claim or conflicting owner
blocks new credit. Existing v2 receipts must be imported from their matching
original recharge ledger with `payment_import_existing_v2`; do not use the
generic historical importer for them. The Go overlay adds registry validation
on both found lookup and duplicate-credit replay, and maps P2001/P2002 to
conflict/unavailable instead of 500. Apply and review that patch on the actual
#411 revision before integration; it is not active merely because this file is
present in PR #442.

The historical importer retains source ID, digest, evidence reference, original
amount text, original currency (including NULL), subject and provider identity.
It does not convert values or write a wallet. Source changes and duplicate
provider ownership are retained as conflicts and block the affected claim.
Incomplete history and unresolved conflicts prevent completion of the barrier.
A distinct reviewer may append a resolution with evidence and an authenticated
PostgreSQL session identity; resolution cannot delete claims, change historical
values, credit a wallet or unblock a conflicting claim. The SQL checks the
resolution shape and required registration; it cannot verify whether the cited
evidence or an asserted `confirmed_no_provider_credit` decision is true. Those
require independent human/evidence review, a retention policy and audit.

`fence-audit.sql` performs read-only checks for one named old PostgreSQL role
and one named runtime role: login and role membership, selected wallet/ledger
privileges including column grants, sessions and prepared transactions, and
runtime owner/DDL/import/reviewer permissions. Its success is only the listed
checks for those named identities. It does not discover unknown principals,
remove grants, terminate sessions, revoke credentials, fence old binaries,
network paths, SQLite write mounts, backups or restored clones. All such
external fencing must be performed and independently verified by the owner.
Do not store a `fenced=true` marker and treat it as proof.

Future isolated integration requires a migrator who owns `payment_arb` but is
not the runtime principal. Revoke old credentials and terminate existing old
sessions/transactions; verify any prepared transactions, owner and transitive
role memberships. Grant the runtime principal only `USAGE` on `payment_arb`
and `EXECUTE` on `payment_assert_registered_receipt(text,text,text)` in addition
to its explicitly reviewed wallet/receipt permissions; never grant it registry
DML, migration ownership, import or reviewer functions. Historical importer and
reviewer are separate principals with only their specific function EXECUTE and
schema USAGE; the migration revokes PUBLIC privileges. Test permissions in the
actual deployment and ensure the public wallet tables and triggers cannot be
changed by the runtime/old principals. Epoch authority must exist outside any
restored database and prior credential capabilities must be revoked externally.
The named-role audit requires PostgreSQL 16 or newer. The #411 writer also needs
SELECT and a column-level UPDATE privilege for its `FOR SHARE` authority lock;
the fixture grants only UPDATE(singleton), guarded by the verified
`CHECK (singleton=1)`. Granting epoch mutation is not equivalent.
The data inventory, full source coverage, scope completion, distinct reviewer
identity and operational evidence must all be verified before considering
cutover. A shared/local SQLite inbox is never the global financial authority.

`run-supervised-postgres-test.ps1` bounds the worker and independently cleans
up its uniquely named container by verified exact ID. The worker creates a
local Docker container
with `--network none`, non-root UID 70, no added capabilities, read-only root,
private PID/cgroup/IPC, `--init`, bounded resources, and data/socket only in
tmpfs. It uses synthetic roles/data and a PostgreSQL fixture approximating #411,
never a payment service; a `finally` block stops and removes only its own ID.
The Docker Desktop VM, rootful daemon and runtime are trusted boundaries. This
is not a rootless or real Prisma/Go/PostgreSQL integration test.
