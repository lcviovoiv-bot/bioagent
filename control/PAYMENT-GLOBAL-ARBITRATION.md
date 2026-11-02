# Global payment arbitration — proposed protocol, not an activation plan

The local `PaymentProviderClaim`, Go v1 ledger and Go v2 receipt each cover
different sets of history. Their independent uniqueness constraints cannot
prevent replay of a payment previously credited elsewhere. The `live-cutover`
gate must stay false until the following protocol has been implemented,
reviewed and exercised against real isolated stores and old-writer races.

## Canonical identity and states

Use one authoritative registry for `(provider, mode, merchant_id,
provider_transaction_id)`, with `wecom` canonicalized to `wechat`; `mode`
distinguishes sandbox and live, and app ID is retained and validated separately
without weakening this uniqueness scope. A separate source registry maps
`(source_instance, table, order_id)` to an immutable ledger authority, exact
recipient subject and payment key. Registry claims are append-only and unique;
no environment flag or current phone may select an old order's wallet.

Explicit states are `reserved`, `credit_unknown`, `credited`,
`locally_finalized`, `historical_credited`, and `reconciliation_required` or
`conflict`. Preserve the fixed claim and input through failures. Never release
or change its key/subject/authority because a request timed out, a lookup was
unavailable, or a v2 receipt was absent; none proves historical non-credit.
Disallow `paid` to `pending` and require a unique local receipt linked to the
original ledger in the same transaction as balance and order updates.

Inventory and reconcile local orders and ledgers, Go v1 ledger entries, v2
receipts and provider evidence while writers are quiescent. Import a verified
old credit as an immutable *already credited* registry entry referencing its
original ledger, never by fabricating a v2 receipt or calling credit. Unknown
currency, owner, duplicate transaction, or incomplete evidence remains a
durable case; do not manufacture CNY or infer local ownership. An operator's
choice of `confirmed_not_credited` must be backed by original provider and all
relevant ledger evidence, not an empty v2 query.

## Pending and completed provider payments

The current live gate intentionally blocks new live orders and credits. Before
any production rollout, inventory existing pending and paid orders, notify
operations of a bounded compatibility window, and reconcile in-flight payment
notifications. A signed successful callback with missing historical binding
must not be returned as credited or silently discarded. Implement a restricted
durable verified-notification inbox and an auditable case containing provider,
merchant, transaction, amount, signature/key version, receipt time and a safe
reference to the retained authenticated evidence. Acknowledge only after
durable acceptance and a reliable processing path exist; otherwise return a
retryable failure and alert before provider retry exhaustion. Protect retained
evidence and use merchant profiles selected by the frozen order identity;
current configuration alone cannot validate old merchant/key rotations.

## Fencing and restoration

Pause admissions, drain callbacks and writes, revoke old service/database
credentials and write mounts, and verify every legacy binary, direct SQL writer
and local SQLite writer is fenced before authorizing the new writer. Restrict
wallet, receipt and authority tables to the single controlled writer. Keep
epoch authority outside a restored database and revoke prior writer capability
at the service/network/credential boundary; a copied database's own epoch does
not fence an old or cloned instance. A locally checked flag or lock used only by
cooperating v2 code is not an old-writer fence.

The simplest auditable target co-locates canonical registry, receipt, wallet
and ledger in one PostgreSQL transaction. If SQLite remains a financial
authority, specify its own atomic receipt and a cross-store recovery protocol;
do not call the two databases one atomic transaction or assume backups restore
them consistently.

## Authenticated recovery

Expose recovery only through a separately authenticated service identity with
narrow `payments.recover` permission, not the public callback or a client-owned
tuple. Its input is an order/case ID plus an idempotent operation ID; it must
load the frozen subject, claim and tuple from durable storage, apply the live
fence, and record actor, reason, evidence reference, before/after states and
receipt. For uncertain credit, first look up the exact v2 receipt; matching
receipt permits only a local compare-and-set finalization. Exact v2 absence
permits same-tuple replay only after proving the order belongs solely to the
new v2 path and has never passed a legacy writer. Conflicts, timeouts, denied
lookup or mismatched tuples retain the claim and create an operator case.
Manual resolution requires a distinct higher privilege and immutable evidence.

The worker must atomically claim a specific pending case with a unique lease
token and compare-and-set its previous state and version. Leases expire into
the same pending/unknown state, retaining the original transaction claim and
immutable request; a stale worker cannot finalize after a newer lease exists.
Retry only transient failures with bounded exponential backoff and jitter. A
configured maximum attempt count, permanent mismatch or exhausted deadline
must durably enter dead-letter/manual review and emit an alert within an
operationally defined, independently monitored deadline. Dead-lettering never
releases the transaction claim or changes the subject or wallet. A privileged,
audited manual redrive creates a new operation ID while retaining the exact
claim; the authorization, alert deadline and evidence retention policy must be
approved before implementation is enabled.

## Required isolated tests before enabling

Test concurrent same-key and cross-order/provider transactions across legacy,
local and v2 candidates; old-writer races; local and Go commit/response loss;
Prisma intent/finalization rollback; lookup timeout/401/409 and mismatched
receipts; flag/instance/merchant/key rotation; clone and epoch fencing; paid
state rollback and claim mutation; signed success for unknown legacy orders;
unauthorized recovery and client-supplied tuple substitution. Tests must use
real isolated Prisma, Go and PostgreSQL in addition to existing offline stubs.
No item in this document authorizes production migration or external payment.
