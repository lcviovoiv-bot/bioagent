# Subscription policy defaults

These are conservative initial defaults for the first subscription rollout.
They are configuration and display values only: subscription entitlement,
usage metering, queue admission, and reset enforcement are not enabled yet.
Do not enable `SUBSCRIPTION_POLICY_ENABLED` until those paths enforce this
policy consistently and atomically.

## Proposed defaults

| Plan | Monthly price | Daily usage budget | Pending queue | Concurrent sessions |
| --- | ---: | ---: | ---: | ---: |
| Free | ¥0 | ¥0.10 equivalent | 2 | 1 |
| Pro | ¥100 | ¥1.00 equivalent | 20 | 3 |
| Pro academic | ¥50 | Same as Pro | 20 | 3 |

All values come from `src/lib/billing/subscription-policy.ts`. Pro's daily
budget is exactly ten times Free's. Usage budget is an internal CNY-fen
equivalent accounting unit. It meters LLM and compute consumption together;
it is not wallet cash, prepaid credit, or a fixed price for an individual SKU.
Subscription usage must never debit or silently fall back to the workspace
prepaid wallet.

The proposed reset is 00:00 Asia/Shanghai. When the daily allowance is used,
admit eligible work to the plan's pending queue. If that queue is full, leave
the work waiting for the next daily reset; do not offer or trigger an automatic
prepaid purchase as a fallback. The current service does not enforce this queue
behavior yet.

## Why these starting values

The Biomni Lab pricing FAQ describes a Free plan, a Pro plan at ten times the
Free daily allowance, usage metering based on underlying LLM and compute, and a
flexible queue whose capacity can change. It does not publish absolute daily
budgets or fixed queue capacities. The present values therefore provide a
small initial budget and bounded queues while leaving the stated 10x ratio
intact.

The proposed Pro budget is ¥1.00 equivalent per day. Using a 30-day planning
month, that is at most ¥30 equivalent of metered usage against a monthly price
of ¥100, or ¥50 for eligible academic users. This is a conservative budget
comparison, not a cost estimate, margin forecast, or profitability guarantee;
actual provider costs and compute prices can vary. Review it with observed
LLM and compute costs before enabling billing.

Reference: [Biomni Lab Pricing FAQ](https://docs.biomni.phylo.bio/pricing-faq.md)
and the local captured copy at `docs/biomni-rebuild/phylo-lab-docs/pricing-faq.md`.
