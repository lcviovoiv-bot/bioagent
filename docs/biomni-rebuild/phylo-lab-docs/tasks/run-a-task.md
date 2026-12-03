# Run a task

> Start a task, answer BioAgent's questions, approve its plan, steer the run and pick up the result

A task is one conversation with BioAgent about one piece of work. This page
follows a task from the first message to the finished answer: what BioAgent may
ask you along the way, how to change direction while it works, and what to do
when it finishes.

## Ask a question with your data

1. In the project sidebar, select **+ Task**. A new task opens with
   **Hi** and your name above the message box.
2. Add your data. Drag files onto the message box and let go when you see
   **Drop files here**, or select **+** and choose **Upload files**. Each file
   shows as a chip in the message box.
3. Type what you want to find out in the box (**What biomedical task can I
   help you with today?**). Plain words are fine.
4. Press Enter or select **Send**. Use Shift+Enter for a new line.

The task opens with your message and its files, and BioAgent starts working.

For other ways to add data, see
[Bring in your data](/docs/data/bring-in-your-data). For how to word a request so
BioAgent gets it right the first time, see [How to prompt](/docs/how-to-prompt).

## Answer clarifying questions

When a choice would change the result and your message doesn't settle it,
BioAgent asks before it guesses. Its message starts with **Before I proceed, I'd
like to clarify a few things:** and lists numbered questions.

1. For each question, select an option. Some questions let you pick more than
   one.
2. If none of the options fit, select **Other** and type your answer.
3. Select **Submit**. BioAgent carries on with your answers.

The questions then fold into a line that reads **Clarification answered**.
Select it to see what you chose. If [Auto mode](#let-bioagent-carry-on-with-auto-mode)
is on, BioAgent answers the questions itself and the line also shows
**Auto-answered**.

### Confirm a skill

Sometimes BioAgent finds a skill that could change how it does the work. It
stops and asks **Use skill?**, with the skill's name and a short description.

* Select **Use** to have BioAgent follow the skill.
* Select **Don't use** to carry on without it.

Select the skill's name to read it first. For what skills are, see
[Skills](/docs/features/skills-and-capabilities).

> [!TIP]
>
> While BioAgent waits for your answer, the task is listed under **Awaiting input**
> in the project sidebar, so you can find it again.

## Review and approve the plan

For a large piece of work with an open choice, such as a multi-step analysis
or a long compute run, BioAgent writes a plan before it starts. Shorter requests
go straight to work.

The plan appears in the chat as a card with the plan's title. It describes the
steps, what you'll get and what BioAgent is assuming. Below it, the message box
asks **Does this plan look good to you?** You have three choices:

* **Approve it.** Select **Yes, proceed with the plan**. BioAgent starts the
  work, and the plan card shows **Approved**.
* **Change it.** Type what you want different in **Tell BioAgent what you want
  to change in the plan...** and press Enter. BioAgent sends back a revised plan
  for you to review.
* **Skip it.** Select **No, continue without a plan**. BioAgent carries on
  without the plan.

Select the card's title to fold or unfold the plan. If
[Auto mode](#let-bioagent-carry-on-with-auto-mode) is on, BioAgent approves the
plan itself and the card shows **Auto-approved**.

## Follow and steer the run

### Watch the progress

While BioAgent works, a status line under your message shows what it's doing,
such as **Thinking**, **Executing** or **Setting Up Your Machine**. The steps
it has taken appear above the status line.

The **To-dos** panel on the right lists the steps BioAgent plans and ticks them
off as it works. To read the code behind any step, see
[Check the code](/docs/tasks/review-results#check-the-code).

### Steer without stopping

You don't have to wait for BioAgent to finish to change its course.

1. Type in the message box (**Message anytime to steer agent behavior...**)
   and press Enter.
2. Your message waits above the box with a clock icon. When BioAgent finishes
   its current step, it reads the message and adjusts.

If you need BioAgent to act on it right away, select **Send now** on the queued
message. BioAgent stops its current step and reads your message.

### Let BioAgent carry on with Auto mode

> [!NOTE]
>
> On BioAgent Cloud, Auto mode is on for everyone. On dedicated and enterprise
> deployments, it depends on your workspace.

With Auto mode on, BioAgent doesn't stop to wait for you. It picks its own
answers to clarifying questions, notes what it assumed, approves its own plan,
and uses a skill it finds without asking **Use skill?**. Use it for long tasks
you want to leave running.

1. In the message box, select **Run options** (the sliders icon next to
   **+**).
2. Turn on **Auto** (**Auto-answer clarifications and approve plan
   reviews.**). The button now reads **Auto**.
3. To turn it off, open **Run options** again and turn off **Auto**.

Each new task starts with Auto off. You can switch it on or off before you
send the first message or while the task runs. The change applies to the next
question or plan; if BioAgent is already waiting for you, answer that one
yourself.

| Where | What you see when Auto mode decided |
| - | - |
| Clarifying questions | **Clarification answered** with **Auto-answered** |
| Plan card | **Auto-approved** instead of **Approved** |

Select the line or the plan card to see what BioAgent chose.

> [!TIP]
>
> For complex or costly work, such as a long compute run, leave Auto off and
> answer the questions and review the plan yourself. Your choices usually give
> better results than BioAgent's guesses.

### Pause and resume

1. To pause, select **Pause** in the message box. It replaces **Send** while
   BioAgent is working and the box is empty.
2. The status line reads **Interrupted**.
3. To carry on, select **Resume**. You can also send a new message, and BioAgent
   continues with it.

### Get an email when the task ends

You can leave a long task running and get an email when it ends.

1. Select **+** in the message box and point to **Alerts**.
2. Turn on **Email me when this task ends**. The email goes to your account
   address.
3. Under **Keep alerting for**, choose **1 day**, **1 week** or **1 month**.

The email is sent when the task completes, needs your input, or fails. After
the time you chose, alerts stop on their own. While an alert is on, the **+**
menu shows **On** next to **Alerts**.

### If a run pauses at your usage limit

There's a limit on how much a single message can use. If one message reaches
it, BioAgent pauses the run and shows **Paused at your single message limit.**

* Select **Continue** to let BioAgent keep going.
* The card also links to where the limit is set. What it offers depends on
  your plan and role.

For how usage works, see [Models and compute](/docs/features/models-and-compute)
and the [Pricing FAQ](/docs/pricing-faq).

## Open the report and follow up

When a task writes a report, the answer ends with a card that says **Click to
view full report**. Select it to open the report in a tab beside the chat. For
more on reading, checking and exporting results, see
[Review and check results](/docs/tasks/review-results).

Under the latest answer, **Follow-up questions** suggests what to ask next.
If the list is folded, select **Follow-up questions** to open it.

1. Select a question. It fills the message box.
2. Edit it if you like, then press Enter.

To remove a suggestion you don't want, select the **×** at the end of its row.

## Build on a finished task

A finished task stays open for more questions. Send another message in the
same task and BioAgent builds on what it has already done.

To try a different direction without changing the original task, start a new
task from an answer. See
[Start a new task from an answer](/docs/tasks/review-results#start-a-new-task-from-an-answer).

## FAQs

> [accordion] Why didn't BioAgent show me a plan?
>
> BioAgent writes a plan for large, multi-step work where a choice is still
> open and a wrong guess would be costly. For most requests it states its
> assumptions and starts. You can still steer it while it works.

> [accordion] BioAgent ran its plan without asking me. Why?
>
> Auto mode is on for this task, so BioAgent answered its own questions and
> approved its own plan. The plan card shows **Auto-approved**. To be asked
> next time, open **Run options** and turn off **Auto**.

> [accordion] Can I leave the page while a task runs?
>
> Yes. The task keeps running. Turn on **Email me when this task ends** under
> **+** → **Alerts** to hear when it finishes, needs input or fails.

> [accordion] What happens to a message I send while BioAgent is working?
>
> It waits above the message box until BioAgent reaches its next step, then
> BioAgent reads it and adjusts. Select **Send now** to have BioAgent read it
> straight away.

> [accordion] I paused a task by mistake. Is the work lost?
>
> No. Select **Resume** or send a message, and BioAgent carries on from where it
> stopped.

## Related guides

> [card] [Review and check results](/docs/tasks/review-results)
>
> Find a task's files, check its sources and code, and follow up.

> [card] [Get started](/docs/quickstart)
>
> Set up a project and run your first task.

> [card] [How to prompt](/docs/how-to-prompt)
>
> Write requests BioAgent can act on the first time.

> [card] [Bring in your data](/docs/data/bring-in-your-data)
>
> Upload files and attach them to a task.
