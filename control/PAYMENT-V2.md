# Payment receipt v2 (candidate, disabled by default)

This candidate is not production acceptance. Real PostgreSQL concurrency, BFF
integration, historical-order reconciliation and recovery testing remain required.

## Contract

All routes require the existing `X-Biogenius-Service-Token`. Resolve additionally
requires a valid Go `zs_session`; the authenticated Go UID is the only source of
the recipient identity, never a request phone or client-supplied UID.

- GET `/v2/internal/wallet/payment-recipient` returns `protocolVersion: 2`,
  `ledgerInstanceId`, `recipientUserId`, `recipientSubject`.
- POST `/v2/internal/wallet/payment-credit` accepts those fields plus `paymentKey`,
  `amountFen` (integer 100..5000000), `currency: CNY`, `mode: live`, `provider`
  (`wechat`, `alipay`, `unionpay`), `merchantId`, `providerTransactionId`.
  Returns `{receipt, replayed}`. Receipt includes the request fields plus
  `ledgerId`, `writerEpoch`, `createdAt`.
- POST `/v2/internal/wallet/payment-credit/lookup` accepts the four binding fields
  and `paymentKey`; returns `{found, receipt}`. Conflicting identity returns 409.

Subject is `control:<ledgerInstanceId>:<goUID>`. The BFF must persist this stable
identity and verify gateway signatures, merchant, currency, amount and provider
transaction before credit. A phone match is not proof that an existing Next
account belongs to that Go UID. Ambiguous historical accounts require explicit
reconciliation, not automatic linking.

Missing/disabled authority returns 503; never fall back to another wallet,
recipient, key or phone. Duplicate exact receipts return the original ledger;
changed tuples conflict. `payment_key` and `(provider,mode,merchant,transaction)`
are globally unique within the ledger database. The receipt, wallet and ledger
commit together, with a deferred receipt-to-ledger FK.

## Cutover and restore requirements

Migration creates an authority instance but does not enable credits. Operations
must independently supply `BIOAGENT_PAYMENT_WRITER_EPOCH`; its nonempty value must
match the enabled database authority. Each operation holds a SHARE lock until
commit. Updating the authority waits for those transactions to finish. Previously
accepted receipts remain replayable after a legitimate epoch rotation.

The old service phone-addressed credit API returns 410 permanently. The public
direct-recharge API returns 403 after authentication. Neither can mint money.
Deploying this candidate before the BFF supports v2 would interrupt credit;
coordinate maintenance and migration rather than silently enabling it.

Before cutover: stop/drain all old binaries and callback writers, inventory and
reconcile historical pending/paid orders, back up both authorities, apply and
verify schema, deploy matching BFF/controller versions, then activate a fresh
externally provisioned epoch. Preserve real historical currencies and amounts.
Do not treat an unknown order as CNY. This document does not authorize activation.

Before restoring a database: revoke the old epoch outside the database backup,
stop ingress and all writers, restore into an isolated target, reconcile provider
receipts and acknowledged credits, then provision a new epoch and enable exactly
one writer authority. Instance IDs alone do not fence a cloned database. A clone
that retains the active epoch and credentials remains dangerous; do not give
clones those credentials. Never restore the external active epoch with the DB.

Cash refunds, provider polling/cancellation and historical order migration are
separate unfinished work. Wallet task settlement is not a payment refund.

## Validation

Run tests with an isolated, disposable PostgreSQL database explicitly provided as
`BIOGENIUS_GO_TEST_DATABASE_URL`; missing DB tests skip and are NOT acceptance.
Current tests include concurrent same-key credit, cross-UID and changed-tuple
conflicts, provider-transaction uniqueness, phone changes, epoch rotation/freeze,
authority lock exclusion, strict JSON and authentication/retired-route checks.
Existing v1 positive tests must be reconciled with intentional route retirement;
do not delete them or claim an incomplete suite is green.
