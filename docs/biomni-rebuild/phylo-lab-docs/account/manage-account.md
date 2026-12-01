# Manage your account and usage

> Set your preferences, pick a model for each task, keep an eye on your usage, upgrade to Pro, and manage your profile and privacy

Settings is where you tell BioAgent how you like to work, see your plan and
usage, and manage your profile and privacy.

> [!NOTE]
>
> This page describes a personal workspace. Team and enterprise workspaces can
> show different sections, and settings such as Personalization and Privacy are
> kept separately for each workspace you belong to.

## Set your preferences

### Open Settings

1. Select your profile picture or initials at the bottom of the left rail.
2. Select **Settings**. Settings opens on **Usage & Billing**.
3. Under **Workspace**, select **Personalization**.

The Settings menu groups its sections under **Account** (your profile),
**Workspace** (personalization, projects, billing) and **Data** (privacy and
data sources). For project-level instructions under **Projects**, see
[Projects and Drive](/docs/features/projects-and-drive).

### Choose a coding language and figure format

* **Preferred Coding Language**: choose **Python**, **R** or **Any**. With
  **Any**, BioAgent picks the language for each task.
* **Image Output Format**: choose **PNG**, **SVG** or **Any**. SVG figures
  scale cleanly for publications.

Your choice saves as soon as you select it.

The same card also has **Theme** (**Classic** or **Modern** borders) and
**App Language**, which sets the language of menus, labels and buttons
(English, Japanese, Chinese, Spanish or French).

### Add custom instructions

**Custom Instructions** are standing preferences BioAgent follows in every task,
such as "Report BH-adjusted p-values" or "Use SI units".

1. Type an instruction in the **Add new entry...** box.
2. Select **+** to add it to the list. Repeat for more instructions.
3. Select **Save Changes**. You see **Saved successfully!** when it's done.

> [!WARNING]
>
> Custom instructions don't save on their own. If you leave without selecting
> **Save Changes**, your edits are lost.

To edit an instruction, change its text in the list and save again. To remove
one, point to it, select the **×**, then save. Don't put passwords or API
keys in your instructions.

### Reuse earlier results and get an automatic review

Two switches at the bottom of the card change how BioAgent works in your tasks.
Each one saves as soon as you flip it.

* **Use previous session results**: BioAgent can read and reference result files
  from earlier tasks in the same project. Turn it off for a fresh start each
  task.
* **Auto scientific review** (Experimental): for substantial scientific work,
  BioAgent asks for a scientific review and fixes the actionable findings on its
  own. See [Scientific review](/docs/features/scientific-review).

## Choose a model

Each task runs on a model profile. The model selector sits in the message box,
next to the send button. If you don't see it, make the window wider: it's
hidden on very narrow screens.

| Profile | What it's for |
| - | - |
| **Standard** | Everyday tasks. Uses the least of your usage. |
| **Max** | The most capable model. Uses the most of your usage. |
| **Adaptive** | Picks a model for each task automatically. Usage depends on the model it picks. |

To change the model for a task:

1. Select the model name in the message box (for example **Standard**).
2. Select **Standard**, **Max** or **Adaptive**.

Your next message uses the new model. You can also pick the model before you
start a new task.

You can only switch while BioAgent is idle. While a reply is in progress, the
selector is greyed out and shows **Available once the current response
finishes.**

> [!TIP]
>
> Start with Standard. Switch to Max for a hard analysis, then back to Standard
> for routine follow-ups. Your usage lasts longer that way.

Some workspaces also offer more profiles or a **Custom** submenu. See
[Models and compute](/docs/features/models-and-compute).

## Check your usage

Usage depends on the models and compute your tasks use, not on how many
messages you send. A multi-step analysis uses more than a quick question. See
the [Pricing FAQ](/docs/pricing-faq) for what counts.

### From the message box

1. Select the model name in the message box.
2. Point to **Usage**.

The **Today** row shows how much of today's allowance is **left** and when it
resets, for example "62% left · resets in 7h 18m". The bar fills as you use
your allowance.

### In Settings

Open **Settings**. The **Usage & Billing** card shows your **Plan** and your
**Daily usage**: the share of today's allowance you've already **used**, with a
countdown to the reset. If your account also has a weekly or monthly limit,
each one gets its own row with its reset date.

### When you reach your limit

Once you pass your daily allowance, BioAgent can queue new messages instead of
running them straight away. The message box shows **Message queued** with an
estimated wait. Select **Notify me** to get a browser notification
when it starts, or **Cancel** to drop it.

If you keep going, BioAgent may stop accepting new messages until your usage
resets. A banner above the message box says when you can try again. On the Free
plan it reads **You've used up your daily usage.**, and both the banner and the
queued message have an **Upgrade to Pro** button that takes you to **Usage &
Billing**.

### When one message uses a lot

BioAgent also pauses a single message that gets very expensive. The task shows
**Paused at your single message limit.** Select **Continue** to let it carry
on. The card also has **Upgrade** on the Free plan, or **Raise limit** on Pro.

On Pro, you can set this limit yourself:

1. On **Usage & Billing**, find the **Single message limit** card.
2. Type the share of your daily limit one message may use.
3. Select **Save**.

## Upgrade to Pro

Pro gives you a higher daily usage allowance, more tasks running at the same
time, and priority access to HPC jobs. See the [Pricing FAQ](/docs/pricing-faq) for
prices, the academic discount and how much more usage you get.

### Subscribe

1. Open **Settings**. It opens on **Usage & Billing**.
2. Select **Upgrade to Pro**. The button shows your price, including the
   academic discount if your email qualifies.
3. Read the plan summary and select **Add payment method**.
4. Enter your payment details on the secure Stripe checkout page.
5. Back in BioAgent, the upgrade dialog opens again with your payment method on
   file. Select **Subscribe for** (the button shows your price).

BioAgent shows **Activating Your Pro Plan…** while it sets up your plan. This
usually takes 10–20 seconds. When you see **Your Pro subscription is now
active!**, the card switches to your Pro plan, with your price, next payment
date, payment method and daily usage.

> [!NOTE]
>
> Adding a payment method doesn't charge you. You're only charged when you
> select **Subscribe for**.

If you have a coupon, use it on the **Usage & Billing** card instead:

1. Select **Have a coupon code?**.
2. Enter the code and select **Apply**.

### Manage or cancel Pro

All of these are on the **Usage & Billing** card:

* **Change your card**: on the **Payment method** row, select **View**, then
  **Update**. Stripe opens so you can change it.
* **Change invoice details**: under **Billing details**, select **Update
  billing details**. See the [Pricing FAQ](/docs/pricing-faq) for what you can
  change.
* **Cancel**: select **Cancel subscription**, then **Yes, cancel**. You keep
  Pro until the end of the period you paid for, then move to the Free plan.
  Changed your mind before then? Select **Resubscribe**.

## Manage your profile and privacy

### Edit your profile

1. Open **Settings** and, under **Account**, select **Profile**.
2. Update your name, **Profile Photo**, **Organization**, **Title**,
   **Research Links** (Google Scholar and website), **ORCID iD** or
   **Research Areas**.
3. Select **Save**. You see **Profile updated.**

### Change your account email

1. On **Profile**, next to **Account email**, select **Change email**.
2. Enter the address under **New email address** and select **Send
   verification code**.
3. Enter the 6-digit code from that inbox and select **Verify and switch
   email**.

BioAgent signs out your other browser sessions and sends a notice to your old
address. If your current email gets the academic discount and the new one
doesn't, BioAgent warns you before you switch: the discount is removed. The email
your invoices go to is separate; change it under **Billing details**.

### Choose whether your tasks help train models

1. Open **Settings**.
2. Under **Data**, select **Privacy**.
3. Turn **Help improve BioAgent** on or off.

The switch decides whether your task sessions may be used to train and
improve BioAgent AI models. It's on unless you turn it off. A change applies to
your new tasks in this workspace only; existing tasks keep their setting.

### Get an email when a task ends

There's no notification setting in Settings. Turn alerts on per task instead:

1. In the task, select **+** in the message box, then **Alerts**.
2. Turn on **Email me when this task ends**.
3. Under **Keep alerting for**, choose **1 day**, **1 week** or **1 month**.

BioAgent emails your account address when the task completes, needs your input,
or fails.

### Log out

1. Select your profile picture at the bottom of the left rail.
2. Select **Log out**.

## FAQs

> [accordion] Do my custom instructions apply to every task?
>
> Yes, every task in the workspace where you saved them. For instructions
> that should apply to one project only, use project settings instead. See
> [Personalization and memory](/docs/features/memory).

> [accordion] Why does Settings show a different percentage from the model menu?
>
> They count in opposite directions. **Daily usage** in Settings shows how
> much you've used today. The **Today** row in the model menu shows how much
> is left.

> [accordion] When does my daily usage reset?
>
> Once a day. The **Today** row in the model menu and the **Daily usage** row
> in Settings both show how long is left until the reset.

> [accordion] How do I delete my account?
>
> Settings doesn't have a delete option. Contact support and we'll help. See
> [Contact support](/docs/support/customer-support).

## Related guides

> [card] [Models and compute](/docs/features/models-and-compute)
>
> How model profiles and compute work.

> [card] [Personalization and memory](/docs/features/memory)
>
> Personal and project-level instructions.

> [card] [Pricing FAQ](/docs/pricing-faq)
>
> Plans, prices, academic discount and billing.

> [card] [Contact support](/docs/support/customer-support)
>
> Help with your account, billing or access.
