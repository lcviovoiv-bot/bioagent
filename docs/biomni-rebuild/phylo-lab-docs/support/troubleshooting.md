# Find and fix a problem

> Match what you see in BioAgent to its cause, try the fix, and know when to ask for help

Start from what you see on screen. Each section below names a symptom, explains
why it happens, and lists the fixes to try in order, with a link to the guide
that covers the feature in full.

> [!NOTE]
>
> BioAgent is set up differently for each plan and workspace, and your
> organization can turn some features off. If a control from these docs is
> missing, check with your workspace admin before you report a bug.

| What you see | Go to |
| - | - |
| **Too many files**, or upload options are greyed out | [A file fails to upload or attach](#a-file-fails-to-upload-or-attach) |
| **Message queued**, or a usage limit banner | [My message is queued or a usage limit stopped it](#my-message-is-queued-or-a-usage-limit-stopped-it) |
| **Paused at your single message limit.** | [The run paused partway through](#the-run-paused-partway-through) |
| The task isn't moving, or it shows **Awaiting input** | [The task seems stuck](#the-task-seems-stuck) |
| **Auto-answered** or **Auto-approved**, and BioAgent didn't ask you | [BioAgent didn't ask before running its plan](#bioagent-didnt-ask-before-running-its-plan) |
| **Failed**, **Interrupted**, or a pipeline that stopped | [The task failed or stopped](#the-task-failed-or-stopped) |
| **Preview not available for this file type** | [A file shows no preview](#a-file-shows-no-preview) |
| You can't find a file BioAgent says it made | [A result file is missing](#a-result-file-is-missing) |
| **Review** is missing, greyed out, or failed | [Review is unavailable or failed](#review-is-unavailable-or-failed) |
| **Access Restricted** or **Unable to Load Replay** | [A shared replay fails to open](#a-shared-replay-fails-to-open) |
| No model menu, or it's greyed out | [The model menu is missing or greyed out](#the-model-menu-is-missing-or-greyed-out) |
| No **Import from cloud storage** or **Connectors** | [Cloud import or connectors are missing](#cloud-import-or-connectors-are-missing) |

## A file fails to upload or attach

**Why it happens:** a single message takes at most 100 files, and your
organization's admin can turn file uploads off.

1. If you see **Too many files**, you added more than 100 files to one message.
   The message reads **You can attach up to 100 files at a time. Please zip the
   files into a single archive and attach the zip instead.** Zip the files and
   attach the archive.
2. Cloud imports have the same cap. When you pick more than 100 files, the
   import dialog asks you to zip them and import the zip. When you import a
   folder by link and it holds more than 100 files, you see **Folder has more
   than 100 files.** Zip the files and import the archive.
3. If **Upload files** and **Upload folder** are greyed out and the **+** menu
   says **Your organization's admin has disabled file uploads.**, uploads are
   turned off for your account. Ask your workspace admin for upload access.
4. If the same file still fails, note its name, size and type, and the exact
   message you saw, then [report a bug](/docs/support/bug-reporting).

For every way to bring files in, see [Bring in your data](/docs/data/bring-in-your-data).

## My message is queued or a usage limit stopped it

**Why it happens:** you've used your daily usage allowance, so BioAgent holds new
work until the allowance resets or you use a prepaid balance.

1. If the message box shows **Message queued** and **You've reached your daily
   limit. Estimated wait: about** a number of minutes, you can leave it. The
   message starts on its own.
2. Select **Notify me** to get a browser notification when it starts, or
   **Cancel** to drop the message.
3. If you have a prepaid balance, select **Start now** to skip the wait. If you
   don't, **Add funds** adds one. In a team, the card says **Ask an admin to add
   funds to skip the wait.**
4. If a banner says **You've used up your daily usage.** or **You've reached
   your daily usage limit.**, wait until the time it shows, then send again.
   On the Free plan, the banner also offers **Upgrade to Pro**.

For how allowances work, see
[Manage your account and usage](/docs/account/manage-account) and the
[Pricing FAQ](/docs/pricing-faq).

## The run paused partway through

**Why it happens:** one message used more than your single message limit, or
your prepaid balance ran out while the task was working.

1. If the task shows **Paused at your single message limit.**, select
   **Continue** to let BioAgent carry on.
2. To change the limit, select **Raise limit** (Pro) or **Upgrade** (Free) on
   the same card. You can also set it on the **Single message limit** card in
   **Usage & Billing**. If the card says **Contact an admin to change this
   limit.**, ask your workspace admin.
3. If the task shows **Paused because your balance ran out. Add funds to finish
   your work.**, select **Add funds**. If it says **Paused because your team's
   balance ran out. Ask your admin to add funds.**, ask your workspace admin.
4. If it shows **Paused because your balance couldn't be checked. Send a message
   to try again.**, send any message to retry.

See [Run a task](/docs/tasks/run-a-task#if-a-run-pauses-at-your-usage-limit) for
what happens to the work in progress.

## The task seems stuck

**Why it happens:** BioAgent is usually waiting for you, or working in the
background, rather than stuck.

1. Look in the project sidebar. A task listed under **Awaiting input** is
   waiting for your answer.
2. Open the task and scroll to the latest message. Answer the questions that
   start **Before I proceed, I'd like to clarify a few things:**, or answer
   **Does this plan look good to you?** with **Yes, proceed with the plan**.
3. If the task shows **Waiting on agents**, it continues on its own when the
   agents it started finish.
4. If nothing has changed for a long time and the task isn't waiting for you,
   note the task link and the last step shown in the trace, then
   [report a bug](/docs/support/bug-reporting).

See [Run a task](/docs/tasks/run-a-task#answer-clarifying-questions) for how to
answer each kind of prompt.

## BioAgent didn't ask before running its plan

**Why it happens:** Auto mode is on for the task, so BioAgent answers its own
clarifying questions, approves its own plan and uses skills without asking.

1. Look at the **Run options** button next to **+** in the message box. If it
   reads **Auto**, Auto mode is on.
2. Select the **Clarification answered** line (marked **Auto-answered**) or
   the plan card (marked **Auto-approved**) to see what BioAgent chose.
3. If a choice is wrong, type the correction in the message box. BioAgent reads
   it when it finishes its current step, or straight away if you select
   **Send now**.
4. To be asked next time, open **Run options** and turn off **Auto**.

See [Run a task](/docs/tasks/run-a-task#let-bioagent-carry-on-with-auto-mode).

## The task failed or stopped

**Why it happens:** a step ran into an error, the run was paused, or a pipeline
hit a budget, plan, or capacity limit.

1. If a step in the trace shows **Interrupted**, the run was paused. Send a new
   message and BioAgent continues with it.
2. If the task is marked **Failed**, hover over your last message and select
   **Retry** (**Send this prompt again**). You can also ask BioAgent what went
   wrong and how to fix it.
3. If a pipeline shows **Stopped: this submission's budget was reached. Set a
   new budget before resuming.**, set a new budget, then resume it.
4. If a pipeline shows **Stopped: the account's plan or usage limit blocked
   more work. Check billing details before resuming.**, check your usage in
   **Usage & Billing** first.
5. If a pipeline shows **Waiting for pipeline capacity**, it starts when a slot
   opens. To free one, cancel another pipeline from the **Pipelines** panel.
6. If the error points to BioAgent rather than your inputs, note the task link
   and the failing step, then [report a bug](/docs/support/bug-reporting).

For pipeline status and logs, see [Pipelines](/docs/features/pipelines).

## A file shows no preview

**Why it happens:** the viewer doesn't support the file's format, or the file
is larger than the preview limit.

1. If **Results** shows **Preview not available for this file type**, the file
   has no built-in viewer. Download it to open it on your computer.
2. The genome browser doesn't open compressed tracks such as `.vcf.gz` and
   `.bed.gz`, or `.sam` and `.bcf` files. Ask BioAgent to save a copy as an
   uncompressed `.vcf` or an indexed `.bam`.
3. If the tab shows **File Too Large to Preview**, download the file instead.
   Genome browser files over 500 MB don't preview.
4. If a BAM file opens without reads, make sure its index sits in the same
   task's results with the full file name plus `.bai`, such as
   `sample.bam.bai`.

See [View genomics and imaging files](/docs/viewers/genomics-and-imaging) for the
formats each viewer opens.

## A result file is missing

**Why it happens:** the **Results** panel is hidden, or the list hasn't
refreshed since BioAgent saved the file.

1. If you don't see **Results**, select **Layout** in the task header and turn
   on **Results**.
2. Select **Refresh results from storage** (the refresh icon in the Results
   header).
3. Ask BioAgent in the same task to list every file it created and where it
   saved each one.
4. If BioAgent names a file that doesn't exist, [report a bug](/docs/support/bug-reporting).

See [Review and check results](/docs/tasks/review-results).

## Review is unavailable or failed

**Why it happens:** **Review** appears only under the latest finished answer,
and only one review runs at a time.

1. Wait for BioAgent to finish its answer. **Review** is unavailable while the
   agent is working.
2. Look under the latest answer. Earlier answers, and answers you've already
   replied to, don't show **Review**.
3. If another review is running, wait for it to finish, or select **Stop** to
   cancel it.
4. If you see **Scientific review failed — please try again.**, select **Try
   again**.

See [Scientific review](/docs/features/scientific-review).

## A shared replay fails to open

**Why it happens:** the link is invite-only and you aren't signed in with an
invited email, or the owner revoked it.

1. If the page says **Access Restricted**, select **Sign In** and sign in with
   the email address you were invited with.
2. If it says **You do not have access to this shared replay. Ask the owner to
   invite you.**, you're signed in with an email that isn't on the invite list.
   Sign in with the invited address, or ask the owner to invite you.
3. If the page says **Unable to Load Replay** and **This shared replay was not
   found or the link has been revoked.**, ask the owner for a new link.
4. If the replay opens but its files don't, the owner turned off **Include
   BioAgent-generated files** when sharing. Ask them to turn it on.

See [Share results with colleagues](/docs/teams/share-results#open-a-shared-replay).

## The model menu is missing or greyed out

**Why it happens:** you can't switch models mid-response, and the choice of
models depends on your plan and workspace.

1. If the model menu is greyed out with **Available once the current response
   finishes.**, wait for BioAgent to finish, then switch. If it says **Available
   once the pending message is sent.**, wait for your queued message to send.
2. A task that another task started runs on a fixed model, so it has no model
   menu. Change the model in the task that started it.
3. If a model in the **Custom** submenu shows **Unlock**, it isn't included in
   your plan yet.
4. If you don't see the model menu at all, ask your workspace admin which
   models your workspace offers.

See [Models and compute](/docs/features/models-and-compute).

## Cloud import or connectors are missing

**Why it happens:** cloud import and MCP connectors are off by default, and
each workspace turns them on separately.

1. Select **+** in the message box and look for **Import from cloud storage**.
   If it isn't there, cloud import isn't enabled for your workspace, or file
   uploads are turned off for your account.
2. Open **Settings → Connectors**. If you don't see the **MCP Connectors**
   card, connectors aren't enabled for your workspace.
3. Ask your workspace admin to turn on the feature, or to allow the connector
   you need.
4. In the meantime, download the file and attach it with **Upload files**.

See [Import from cloud storage](/docs/features/cloud-storage) and
[Connectors](/docs/features/connectors).

## Still stuck?

1. Select **Help** in the sidebar and choose **Report a bug**. Describe what
   you expected, what happened, and the steps to reproduce it, then select
   **Submit Bug Report**. See [Report a bug](/docs/support/bug-reporting) for what
   to include.
2. For questions about your account, billing, or access, select **Help** in
   the sidebar to see the support options for your workspace. See
   [Contact support](/docs/support/customer-support).

Include the task link, the exact message you saw, and roughly when it
happened. Leave out passwords, tokens, and sensitive data.

## Related guides

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Start a task, answer BioAgent's questions, and steer the run.

> [card] [Bring in your data](/docs/data/bring-in-your-data)
>
> Upload files and folders, or reuse files from your project.

> [card] [Manage your account and usage](/docs/account/manage-account)
>
> Check your usage, limits, and plan.

> [card] [Report a bug](/docs/support/bug-reporting)
>
> Send the BioAgent team the details it needs to investigate.
