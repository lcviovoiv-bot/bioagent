# Subscription policy defaults

These are conservative initial defaults for the first subscription rollout.
They are configuration and display values only: subscription entitlement,
usage metering, queue admission, and reset enforcement are not enabled yet.
Do not enable `SUBSCRIPTION_POLICY_ENABLED` until those paths enforce this
policy consistently and atomically.

## Proposed defaults

| Plan | Monthly price | Daily usage budget | Pending queue | Concurrent sessions |
| --- | ---: | ---: | ---: | ---: |
| Free | ¥0 | 50 subscription usage points (10 fen-equivalent) | 2 | 1 |
| Pro | ¥100 | 500 subscription usage points (100 fen-equivalent) | 20 | 3 |
| Pro academic | ¥50 | Same as Pro | 20 | 3 |

All values come from `src/lib/billing/subscription-policy.ts`. Pro's daily
allowance is exactly ten times Free's. A **subscription usage point** is separate
from the existing wallet credit: five subscription usage points are charged per
fen-equivalent of combined LLM and compute usage. Thus 50 points corresponds to
10 fen (¥0.10) of usage-equivalent and 500 points corresponds to 100 fen
(¥1.00). Subscription usage points are not wallet cash or prepaid credit. The
existing wallet conversion (one wallet point = ¥1) and all money rates remain
unchanged. Flat-price SKU fees are excluded. Subscription usage must never debit
or silently fall back to the workspace prepaid wallet.

`meterSubscriptionUsagePoints` accepts integer fen-equivalent costs and
multiplies their combined total by five. For example, 10 fen-equivalent compute
plus 5 fen-equivalent LLM usage consumes 75 subscription usage points.
Fractional, negative, non-finite, and unsafe cost inputs are rejected. This pure
helper does not persist charges or implement an idempotent final-settlement
guard; subscription metering is still inactive.

The proposed reset is 00:00 Asia/Shanghai. When the daily allowance is used,
admit eligible work to the plan's pending queue. If that queue is full, leave
the work waiting for the next daily reset; do not offer or trigger an automatic
prepaid purchase as a fallback. The current service does not enforce this queue
behavior yet.

## Why these starting values

The Biomni Lab pricing FAQ describes metering based on underlying LLM and
compute and a flexible queue whose capacity can change; its published example
uses a 10x Pro-to-Free allowance. It does not publish absolute daily budgets or
fixed queue capacities. The initial values here use the user-confirmed 10x
ratio (50 / 500 points) and bounded queues while preserving the existing CNY
subscription prices.

The proposed Pro allowance is 500 subscription points per day, equal to ¥1.00
of usage-equivalent on the internal meter. Using a 30-day planning month, that
is at most ¥30 equivalent of metered usage against a monthly price of ¥100, or
¥50 for eligible academic users. This is a conservative budget comparison,
not a cost estimate, margin forecast, or profitability guarantee; actual
provider costs and compute prices can vary. Review it with observed LLM and
compute costs before enabling billing.

Reference: [Biomni Lab Pricing FAQ](https://docs.biomni.phylo.bio/pricing-faq.md)
and the local captured copy at `docs/biomni-rebuild/phylo-lab-docs/pricing-faq.md`.
