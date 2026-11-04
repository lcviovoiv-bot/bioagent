# Billing FAQ

> How BioAgent bills runs, takes payment, issues invoices and handles refunds.

## How does BioAgent charge?

Prepaid, metered usage. Your credit balance **is** money: **1 credit = ¥1.00 (CNY)**. Every run freezes an estimate up front, then settles against actual usage when it finishes; whatever was over-frozen goes back to your available balance.

A run can bill three things:

* **Model usage** — tokens consumed by the conversation and tool calls, priced per model actually used.
* **Compute** — billed per core-hour at **¥0.05 / core-hour** (one core running for one hour).
* **Fixed-price analyses** — billed per job, for example plotting at **¥0.40 / figure**, bulk RNA-seq at **¥6.00 / sample**, and `biogenius-v1` at **¥8.00 / run**.

The settled amount is authoritative. Every freeze and settlement line is listed on the [Billing](/wallet) page.

## Why freeze first and settle later?

Before a run starts we cannot know how many model turns it needs or how long the compute takes, so an estimate is frozen to keep a run from running out of balance midway. When the run ends:

* actual usage below the frozen amount → the difference is returned;
* actual usage equal to the frozen amount → nothing further is charged;
* a run that fails without producing a valid artifact is refunded under the existing failed-run settlement rules.

## What happens if my balance is too low?

The balance check happens at submission. If available credit cannot cover the estimate, the request is rejected and the shortfall is reported — a run never starts and then charges afterwards. Top up on the [Billing](/wallet) page and submit again.

## How do I add credit?

Open the [Billing](/wallet) page in the workbench, choose an amount and complete the payment. Credit is usable as soon as the payment clears. Payments are made in CNY, and invoices are covered in the next section.

## Is the Pro subscription on the pricing page available now?

The Pro plan shown on the [pricing page](/pricing) — **¥100 / month**, **¥50 / month** for eligible academic researchers, 500 subscription usage points per day versus 50 on Free — is **not enabled yet**: it does not charge you and does not throttle or queue you. Until it is enabled, all usage is billed from the prepaid balance described above.

Once subscriptions are turned on, Free and Pro will differ in daily allowance, concurrent sessions and pending queue capacity; the pricing page is the source of truth for those numbers.

## How does the academic price work?

Once Pro is enabled, the academic price is determined from the domain of your registered email address and is shown directly in the upgrade flow — no coupon code. Subscriptions are currently disabled, so no subscription charge can occur today.

## How do teams or enterprises buy?

Enterprise is scoped case by case: private deployment, dedicated compute and data isolation, purchase orders and invoicing, all written into the contract after evaluation. Reach us through the in-product help entry with your team size and intended workload.

## How do invoices work?

Fill in the invoice title, tax ID and delivery details on the [Invoices](/invoices) page and request an invoice for settled amounts. An issued invoice is fixed: update your details before the next one, because an invoice that has already been issued cannot be reissued.

## Can I get a refund?

Refund conditions differ for prepaid balance, settled runs and subscriptions. The full rules are in the [refund policy](/docs/support/refund-policy).

## Is my payment information safe?

We do not store card numbers or payment credentials. Payments are processed by a licensed payment channel (WeChat Pay), and card details never reach our servers. The platform only stores the order number, amount and payment status, for reconciliation and invoicing.
