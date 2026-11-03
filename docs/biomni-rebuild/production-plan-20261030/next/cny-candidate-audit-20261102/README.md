# CNY payment candidate evidence correction — 2026-11-02

Read-only GitHub API audit of exact PR heads. No payment requests, tests, product edits, or secrets were used. PR source blobs were fetched by `contents/{path}?ref={head}` through the existing scoped wrapper, with its process-local gh path set to `D:\BioAgent-coordination-20261102\tools-gh\gh.exe`.

## Exact candidate revisions

- PR408 is open/draft, head `dc4688f790be8512bfe5168b3fdf684ce885235f` (`codex/cny-payment-snapshot-20261102`). Current checks observed: `linux-contracts` SUCCESS, `node-integration` FAILURE; other listed checks queued.
- PR419 is open/draft, head `9aa3ea46ac92a57071db45d3915f713db9a7d12f` (`codex/cny-provider-reconcile-20261102`), based on PR408. Current checks observed: `linux-contracts` SUCCESS, `node-integration` FAILURE; other listed checks queued.
- At both exact heads, the audited files have identical Git blob IDs: `prisma/schema.prisma` `bbabe56f2d40b21259097894aad95f3286633dc2`; `src/lib/payments/orders.ts` `d84fc800949e36cbcbea6072b05f0dc6a7c1a005`; `src/lib/payments/notify.ts` `8c34899548f56dc7b47185b55b29dfcba964097c`. PR419 does not regress or independently modify these files; its added reconciliation code is layered over PR408.

## Prior local stage findings superseded by current PR blobs

The earlier audit cited `E:\ResDomain\outputs\cny-billing-20261102\order-stage` and `notify-stage`. Those are older staged snapshots and must not be cited as PR408/419 behavior. Their old `Math.round`, permissive missing-status checks, and provider transaction ID fallbacks do not occur in the exact current PR blobs for WeChat/Alipay.

## Current candidate behavior by file and line

- Currency/quote snapshot: `prisma/schema.prisma:784-799` adds nullable `currency`, `quoteVersion`, `paymentMode`, wallet authority and merchant identity fields; `providerTxnKey` is unique. Comment at line 784 explicitly keeps historical currency unknown. `orders.ts:101-115` writes new orders with `currency: "CNY"`, `quoteVersion: "CNY_TOPUP_V1"`, and snapshots payment mode, wallet authority, merchant app and merchant IDs. `notify.ts:80-107` rejects historical/missing currency or quote metadata rather than inferring it, and requires live CNY and exact merchant snapshot match.
- Fractional fen: `orders.ts:89-95` uses the supplied amount unchanged and requires `Number.isSafeInteger`, minimum 100 and maximum 5,000,000. The old rounding gap is fixed in this candidate.
- WeChat state/identity/transaction: `notify.ts:272-300` requires signature verification, exact `trade_state === "SUCCESS"`, required order number, configured `appid`/`mchid`, positive safe integer total, `currency === "CNY"`, and required `transaction_id`. Missing state, currency, merchant IDs, order ID or transaction ID fails closed; no order-ID fallback remains.
- Alipay state/identity/transaction: `notify.ts:303-321` requires RSA verification, exact `TRADE_SUCCESS` or `TRADE_FINISHED`, required order number, configured `app_id`/`seller_id`, valid amount and required `trade_no`. Missing status/identity/trade number fails closed. Alipay payload does not independently assert a currency field; the code binds its documented CNY channel contract to the CNY order snapshot, but this is not equivalent to verifying a provider-supplied currency value.
- Cross-order provider transaction uniqueness and callback CAS: `schema.prisma:798-799`; `notify.ts:89-107,118-127,398-403` constructs provider+merchant+transaction identity, checks it against the immutable order snapshot, and uses a conditional update before settlement.
- UnionPay exception: `notify.ts:327-343` verifies RSA but still accepts missing provider status, uses `String(params.queryId || oid)` as transaction ID, and does not return currency or merchant identity. Therefore the WeChat/Alipay fixes do not establish production readiness for UnionPay. Do not say all channels now satisfy these assertions.

## Acceptance boundary

The corrected gaps above are implemented in draft candidates, not accepted production behavior. Both PRs remain drafts and the observed `node-integration` check is failing. Offline fixture or isolated DB coverage cannot establish merchant account correctness, real provider checkout/callback behavior, or production rollout/rollback. Real merchant validation and the UnionPay identity/status contract remain separate gates. This audit did not inspect or change payment secrets or production state.
