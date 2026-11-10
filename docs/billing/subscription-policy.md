# Subscription policy

Pro is sold as a one-off term (30 days monthly / 365 days annual) at the same
numeric price as the reference, in CNY:

| Plan | Price | Daily usage allowance | Concurrent analysis runs | HPC priority |
| --- | ---: | ---: | ---: | ---: |
| Free | ¥0 | 500 points (¥1.00 fen-equivalent) | 1 | 0 |
| Pro | ¥100/month or ¥1,000/year | 5,000 points (¥10.00 fen-equivalent) | 3 | 10 |

Annual billing is ten monthly payments, i.e. two months free (¥83.34/month
equivalent). Prices are charged in CNY with the same numbers as the reference
($100 → ¥100); no FX conversion is applied.

## Usage metering (Biomni-compatible)

Usage is metered from the underlying LLM and compute, not from message counts.
The meter records `fen-equivalent × 5` points:

- completed analysis jobs: the terminal `TaskBill.actualFen` (compute + tokens +
  pipeline price);
- chat turns without an active job bill: the turn's LLM token cost
  (`tokenFen`);
- A1 usage-funded runs: the settled `actualFen` from `settleRuntimeUsage`.

Meter rows live in `SubscriptionUsage`, are append-only and idempotent per
`(userId, kind, refId)`. The civil day and reset use `Asia/Shanghai` at 00:00.
Five points equal one fen-equivalent, matching the reference's 10x ratio and
"LLM and compute share the allowance" description.

## Enforcement

`assertProDailyUsage` runs before a new analysis run. Once the day's points
reach the plan allowance, new analysis runs are refused with
`daily_usage_limit_reached` until the local midnight reset; chat remains
available. `assertProConcurrency` caps active analysis runs at 1 (Free) or 3
(Pro). HPC pull agents claim `Job.priority = 10` (Pro) before default-0 jobs.

The reference offers a paid-balance queue jump. BioAgent does not implement an
automatic wallet fallback: the prepaid wallet and the subscription allowance
remain separate tracks. A refused run must be retried after the reset or after
upgrading.

## Payment and entitlement

`POST /api/pro/checkout` creates a normal `PaymentOrder` plus a `ProCheckout`
row in one transaction. Alipay and WeChat Pay are offered on `/upgrade`. The
verified payment callback (or the sandbox confirmation path) activates a
`ProSubscription` term and deliberately does **not** credit the wallet. A paid
term extends from the current `endsAt`, so paying again before expiry stacks
the new term instead of shortening it.

Refunds and cancellation are not automated yet: cancelling would require a
refund path or a manual adjustment. Do not promise self-service cancellation
until that path exists.

## Academic pricing

The ¥50/month academic price remains a displayed policy only. Eligibility and
automatic discounting are not implemented; the current checkout always charges
¥100/month or ¥1,000/year.
