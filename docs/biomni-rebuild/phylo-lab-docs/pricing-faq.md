> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Pricing FAQ

> Frequently asked questions about BioAgent pricing, plans, and billing

## What does BioAgent cost?

BioAgent offers an Individual Free plan at no cost, an Individual Pro plan at ¥100/month, and a Team plan at ¥100/month per standard seat. Researchers who are approved for the academic discount pay 50% less on eligible paid plans — ¥50/month for Individual Pro or ¥50/month per academic Team seat.

Monthly and annual billing are both available for paid plans; annual plans are billed once per year.

## What counts as "usage" and what does "10x daily usage" mean?

Usage is based on the underlying LLM and compute resources consumed by your requests — not a simple message count. The actual usage per request varies highly depending on task complexity; a quick Q\&A uses far less than a multi-step data analysis. Pro users get 10x the daily usage allowance of Free users. You can check your current daily usage on the [Settings](https://bioagent.cloud/settings) page.

Pro includes a standard daily usage allowance of 10x the Free plan's allowance.
Once you reach that allowance, additional requests may be queued. The queue
provides generous extra capacity but is not an unlimited-usage guarantee. If
the daily limit or queue capacity is reached, new requests may be refused until
usage resets or capacity becomes available. Queue limits may change over time.

To get more done each day, use a mix of models. Open-weight models generally
consume less usage than frontier models, so they are a good choice for most
queries. Reserve frontier models for tasks that open-weight models cannot
complete.

## Individual Free & Pro Plan

### What’s the difference between Individual Free and Pro?

The Individual Free plan has no monthly subscription fee and includes a lower daily usage allowance. The Individual Pro plan costs ¥100/month, or ¥50/month for users approved for the academic discount, and includes a higher daily usage allowance and higher concurrent task limits.

### How does the academic discount work?

The 50% academic discount is not applied automatically. To receive it, contact support with proof of your academic or research-institution affiliation. Once your eligibility is reviewed and approved, Pro is billed at ¥50/month instead of ¥100/month.

### Which institutions qualify for the academic discount?

Eligibility covers universities and recognized research institutions, including non-university research institutes. Eligibility is reviewed manually by our team; it is not decided automatically from your email domain.

### How do I know if the academic discount is applied to my account?

Contact support with proof of your academic affiliation. After your eligibility is approved, your account is billed at the academic price (¥50/month instead of ¥100/month) for Pro.

### My university or institution is not recognized. What should I do?

If your institution is not recognized, please contact us at [bioagent@mail.grokbot.com](mailto:bioagent@mail.grokbot.com) with details about your institution, and our team will review whether the academic discount can be applied.

### How do I upgrade to Pro?

Go to [Settings](https://bioagent.cloud/settings), click "Upgrade to Pro," and complete payment at checkout using WeChat Pay, Alipay, or UnionPay.

### How do I update my payment method?

We do not store card details on your account. Each payment is completed at checkout, where you choose WeChat Pay, Alipay, or UnionPay. To use a different method, simply choose it again the next time you pay.

### How do I cancel my Pro subscription?

You can downgrade from [Settings](https://bioagent.cloud/settings) at any time. Your Pro access continues until the end of your current billing period, then you'll move to the Free plan. No penalties or cancellation fees.

### What happens when I hit my daily usage limit?

Pro includes 10x the Free plan's daily usage. Once that allowance is used,
additional tasks may be queued and run as capacity becomes available. The queue
provides generous extra capacity but is not unlimited. If the daily limit or
queue capacity is reached, new requests may be refused until usage resets or
capacity becomes available. Queue limits may change over time.

### Can I get a refund if I cancel my Pro subscription?

When you cancel, your Pro access continues until the end of the period you already paid for, and you will not be charged again. Mid-cycle cancellations are not automatically prorated. A full refund for the current billing period may be available if you request it within 3 days of payment on a monthly plan (14 days on an annual plan) and have made minimal use of BioAgent since the charge. See our [Refund Policy](https://bioagent.cloud/docs/support/refund-policy) for the full criteria and how to request a refund.

### Is my payment information secure?

Yes. BioAgent does not store your card number. Payments are processed by WeChat Pay, Alipay, or UnionPay, and your card details never pass through our servers.

## Team Plan

### What does the Team plan include?

The Team plan is billed per workspace and gives each member Pro-level access in that shared workspace. Pricing is ¥100/month per standard seat and ¥50/month per academic seat.

### Do team members get their own usage limits?

Yes. Usage limits are enforced per user, not pooled across the workspace. Team members currently get the same daily allowance as Individual Pro users.

### How does academic pricing work?

Academic pricing is reviewed per member. A team can include both standard seats at ¥100/month and approved academic seats at ¥50/month at the same time.

### When am I charged for seats?

Team billing follows a recurring cycle anchored to the date the team subscription starts. Teams can be billed **monthly** or **annually**. At each renewal you are charged for the current number of seats for the upcoming period — the next month on monthly billing, or the next year on annual billing.

When you add a member during the billing cycle, that seat is prorated for the remainder of the cycle. When that prorated charge is collected depends on your plan:

* **Monthly teams:** the prorated amount is added to your next monthly invoice.
* **Annual teams:** the prorated amount is billed at the time the member joins, as a separate charge covering the rest of your annual term — rather than waiting until your annual renewal.

### When does adding a member increase my bill?

Adding a member increases billing when that member actually joins the workspace, not when you send the invitation. On monthly billing the prorated charge appears on your next invoice; on annual billing it is charged at the time the member joins. If you have already removed someone earlier in the same billing cycle and are simply filling that slot back to the same peak seat count, there is usually no additional seat-change charge.

### What happens when I remove a member?

Removing a member revokes their access immediately. It does not create a prorated refund or credit for the current billing cycle — your team keeps that seat for the rest of the period you already paid for, and the lower seat count is reflected at your next renewal. On annual billing this means a removed seat is not credited for the remainder of the year, and the reduced seat count takes effect at your annual renewal.

### If I swap one member for another in the same cycle, do I pay extra?

Usually no. Our billing uses a high-watermark model for mid-cycle seat changes, on both monthly and annual plans. If your team already reached a given seat count earlier in the cycle, removing one member and adding another back to that same count generally does not create an extra charge. Additional prorated charges only happen when the team exceeds its previous peak seat count in that billing cycle. On annual plans this free-swap window covers your entire annual term, not just a single month.

### Can you show me an example invoice for team seat changes?

Yes. Here is an example using our current Team pricing and billing behavior for standard seats:

* A team starts its billing cycle with **3 standard seats**
* Standard seats cost **¥100/seat/month**
* On day 10 of the cycle, the team adds **1 member**, bringing the team to **4 seats**
* On day 15, the team removes **1 member**, bringing the team back to **3 seats**
* On day 20, the team adds **1 member**, bringing the team back to **4 seats**
* On day 25, the team adds **1 more member**, bringing the team to **5 seats**

On the next invoice, the team would be charged for:

* **5 seats for the new month** = `5 × ¥100 = ¥500`
* **1 prorated seat from day 10 to the end of the cycle** = about `21/30 × ¥100 = ¥70`
* **1 additional prorated seat from day 25 to the end of the cycle** = about `6/30 × ¥100 = ¥20`

**Total: about ¥590**

In practical terms, if someone leaves your team and you later replace them during the same billing cycle, you generally will not be charged again just for returning to the same seat count. You would only see an additional prorated charge if your team grows beyond the highest number of seats you already reached in that cycle.

**On annual billing, the same high-watermark logic applies — only the timing changes.** Your seats are billed up front for the year, and any seat addition above your previous peak is billed at the time the member joins (a prorated charge covering the rest of your annual term), rather than waiting for your annual renewal. Removing and re-adding members below your peak remains free for the entire year.

## Invoices & Billing Details

### Can invoices be made out to my university or company?

Yes. When you request an invoice, you provide the invoice title (2–100 characters), which can be your institution or employer rather than you personally.

### What tax details can I put on my invoices?

We issue Chinese tax invoices: a general invoice (增值税普通发票) or a special invoice (增值税专用发票). When you submit an invoice request, provide the invoice type, invoice title, tax ID (a 15/17/18/20-character Unified Social Credit Code), and the email address that should receive the e-invoice. Company address, phone, bank name, and bank account are optional.

The tax ID and other details you submit are used on the invoice; the e-invoice is sent to the email address you provide.

### How do I change my billing address or tax ID after upgrading?

Open the invoices/billing area, edit your invoice profile (invoice title, tax ID, invoice type, and receiving email), and save it as your default. Your updated details are used for invoice requests submitted after that.

On a Team plan, only workspace admins and owners can view or change invoice details; other members cannot see them, so ask an admin on your workspace.

### Can you correct an invoice I have already received?

No. An invoice that has already been issued keeps the details it was issued with and cannot be reissued. Changes apply only to invoice requests submitted after you update your invoice profile.

### Can I change the email address invoices are sent to?

Yes. Your invoice profile includes a receiving email for e-invoices, which can differ from your login email and is useful for routing invoices to accounts payable. Changing your login email does not automatically update that field.
