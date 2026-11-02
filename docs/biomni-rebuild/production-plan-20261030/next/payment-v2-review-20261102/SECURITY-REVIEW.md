# Go payment v2 independent security review — 2026-11-02

Source: /root/phase2_security_review (change-reviewer), read-only independent
review returned to coordinator. Coordinator recorded this report; reviewer did
not edit implementation. Scope: control baseline 32746818, 44 baseline blobs
independently matched against GitHub, two changed existing and five new code/test
files. Later PAYMENT-V2.md is coordinator documentation, not reviewed code.

Conclusion: confirmed P1 closed; no remaining confirmed static blocker. This is
not PostgreSQL, combined BFF or production payment acceptance.

## P1 fixed

InternalCredit initially rejected legacy phone-addressed payments only when an
external epoch environment variable was present. Removing/missing that value
would close v2 but reopen the bypass. It now permanently returns 410 after service
authentication, independent of epoch. Tests cover both empty/nonempty epoch.
Public recharge rejects direct minting with 403 and still requires login.

## Static checks

Recipient resolution requires service authentication and Go session; it derives
stable instance/UID subject without phone linking. Authority is checked under
FOR SHARE until commit, including lookup. Global payment_key and unique
provider/mode/merchant/transaction choose one receipt winner. READ COMMITTED
conflict path rereads and compares the full input tuple without overwriting it.
Wallet, ledger and receipt commit together, using a deferred ledger FK. Request
decoder bounds size and rejects unknown/trailing JSON. Only live CNY integer
amounts 100..5000000 fen are accepted. Repeated migration preserves authority;
new migration defaults disabled.

## Read evidence

local-http-tests.log: 4 PASS (RequiresServiceAndSession, StrictDecode,
PublicRechargeCannotMintCredit, PublicRechargeStillRequiresAuthentication).
SHA256: 984f569de11dffd7476d8be9ce085c93fb95cdec3452a852fa36b1d2f6959fd5.
Reviewer read the log; did not run PG tests or production operations.

## Outstanding acceptance

- Actual PG concurrency: two UIDs same key and same provider transaction with
  different keys; one credit only.
- Changed UID/amount/merchant/provider transaction must conflict without credit.
- Fault after wallet update but before ledger/commit must roll back all effects.
- Authority epoch update exclusion; missing/wrong/disabled epoch closes both
  writes and lookup without fallback-triggering false misses.
- Migration repeat and clone/restore fencing, old-writer exclusion, reconciliation.
- Next freezes v2 identity and verifies entire receipt; no phone/v1 fallback or
  automatic historical order relabeling.

Clones sharing active credentials/epoch, external epoch rollback, and old binary
writers require operational isolation; the code alone cannot prove prevention.

## Reviewed SHA256

```
e9a2e9673a1ae082afc40587c202f2a7f03430a62710fe3f95ec8aae759184bb control/internal/billing/handler.go
fc57d0b90d54ad1b9fe08122323655853c2a6c32c3f9a0b7b84e21f644535cb4 control/internal/billing/payment_v2.go
4d210cf07ab47e7657151ee2b21f2822ac5286a4b3454b1b70a1c7e41d09692c control/internal/billing/payment_v2_handler.go
1148c1db6dc4d18ed7b3cfea44a81f45b74363107c33e53f389301654c6abc95 control/internal/billing/public_recharge_test.go
c568c2283f56ca0d7ef50a70e9b6ee0069e28473532cb65e3c1092f03b043d8c control/internal/billing/payment_v2_test.go
9836797a9d5ce5d7c6449f93ef76cd58ff759dbc31a63bcb638aaf3f7c6e5ab6 control/internal/db/db.go
d3af53f503d49073f9c7db9c2510213c4886c5cf7b6d6802ddd3591ebfc613de control/internal/db/payment_v2.go
```
