# Payment wiring candidate — not enabled for live money

This patch uses the receipt-v2 contract in draft PR #411; that Go service and
its migration are not included or assumed deployed. Draft #435 is unrelated
experimental refund code, not an integrated production path. This document
does not authorize a migration, provider call, deploy, or change of prices.

## Authority, identity, and cross-writer cutover

Local orders and Go-subject orders are separate. A reserved `cpo_` order is
never routed to a local wallet because a feature flag changed or a lookup
failed. Its protocol version, ledger instance, Go user ID and subject come
from the authenticated Go session/service, not a phone number, Next user or
request body. Its payment key and signed provider transaction become durable
before any Go call. Go v2 receipts are accepted only when the full request
tuple matches; timestamps, ledger ID and writer epoch must be valid.

SQLite's `PaymentProviderClaim` unifies claims for the two new order tables,
but does **not** prove global uniqueness across historic local ledgers, old Go
v1 receipts, restored databases or other writers. Before a live cutover, an
independently reviewed procedure must inventory and reconcile historical
pending and paid transactions, reserve canonical provider/merchant/transaction
keys against *all* writers, retire Go v1 and fence all old binaries and direct
database writers, and establish an external epoch against restored clones.
Unknown historical currency, authority or receipt status stays unknown; a
missing Go v2 receipt is not proof that old credit never happened.

Until that authority and fencing exist, `livePaymentCutoverReady()` is a
code-level false gate, not an environment switch. Live order creation and
live callback credit fail closed. This intentionally blocks current live
flows if deployed and is one reason this review patch must not be deployed.
No gateway sandbox payment may be sent to the live/CNY-only Go v2 contract.

## Snapshots and recovery

New orders freeze CNY, quote version, integer fen, mode, provider and merchant
identity. No old row is relabeled. Verify signatures first; reject missing or
non-success state, mismatched merchant/app identity, amount or currency, and
missing transaction ID. UnionPay is unavailable until its signed success and
identity contract is established. Alipay's channel contract is CNY; its
notification is not claimed to contain an independently verified currency.
Provider/merchant/transaction claims are unique across the two new tables;
paid replays must match the same tuple. Credentials for a rotated merchant
must remain available or pending orders fail safely for reconciliation.

The claim and frozen Go input commit locally before the remote request; Go
atomically commits receipt, ledger and wallet. If its outcome or the local
finalization is uncertain, retain the same claim, subject and payment key.
Never release a claim, infer no credit from an unavailable lookup, or credit a
different wallet. The internal recovery primitive accepts only a persisted,
matching claim and replays that exact input; it is not an exposed endpoint.
An authenticated, auditable recovery worker and operational runbook are still
required before live enablement. Remote I/O is outside local DB transactions.

## Verification limits

Node fixture tests use synthetic SQLite, Prisma-shaped adapters and mocked Go
transport; they do not establish real Prisma/Go/PostgreSQL concurrency, real
merchant delivery, fencing of deployed old writers or production migration.
Go #411's independent tests and this patch must be exercised together in an
isolated environment before any activation. No shared Prisma client is
generated and no provider or paid resource is contacted by these tests.
