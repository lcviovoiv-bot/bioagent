# Scientific review

> Ask a second agent to critique a completed BioAgent response

Scientific review asks a separate reviewer agent to check a completed answer.
The reviewer looks for scientific errors, unsupported claims, incorrect use of
data, missing limitations, and places where the evidence does not support the
conclusion. Use it before you rely on or share an important result.

For the other ways to check an answer (sources, code, notes), see
[Review and check results](/docs/tasks/review-results).

## Run a review

1. Wait for BioAgent to finish its answer.
2. Select **Review** under the latest answer.
3. Keep the task open, or carry on elsewhere. The review runs in the
   background.
4. Read the review when it appears beneath the answer.

To cancel a review in progress, select **Stop**.

> [!NOTE]
>
> Only one scientific review runs at a time for a task. **Review** isn't
> available while the agent is still working or when there is no completed answer
> to check.

## Turn on automatic review

You can let BioAgent ask for a review on its own after a turn.

1. Select your profile picture or initials at the bottom of the left rail.
2. Select **Settings**.
3. Under **Workspace**, select **Personalization**.
4. Turn on **Auto scientific review**.

The setting is marked **Experimental** and is off until you turn it on.

## Use the findings

Treat the review as a critique, not a certification. It can point out issues
and suggest corrections, but an AI system still wrote it.

Useful follow-ups include:

```text
Address the review's concerns about the control group and rerun the analysis.
```

```text
Which review findings change the conclusion, and which only affect presentation?
```

```text
Create a revised report that distinguishes observed results from interpretation.
```

## Check important work

For clinical, regulatory, safety-critical or publication-ready work, go
further than the review:

* Inspect the underlying data and generated files.
* Open and verify the cited sources.
* Confirm tool versions, parameters and statistical assumptions.
* Reproduce key calculations independently.
* Have a qualified person review the final conclusions.

> [!WARNING]
>
> Scientific review reduces the chance that an issue goes unnoticed. It does not
> replace expert review or independent validation.

## FAQs

> [accordion] Why can't I select Review?
>
> **Review** appears only under the latest answer, once BioAgent has finished
> it. It stays unavailable while the agent is working or while another review
> for the task is still running.

> [accordion] Do I have to stay on the page while the review runs?
>
> No. The review runs in the background. Come back to the task later and read
> it beneath the answer.

> [accordion] The review failed. What should I do?
>
> The task shows **Scientific review failed — please try again.** Select
> **Try again** to start a new review.

> [accordion] What does automatic review do?
>
> With **Auto scientific review** on, BioAgent can ask for a review of
> substantial scientific work on its own and fix the findings it can act on.
> It's off until you turn it on in **Settings → Personalization**.

> [accordion] Does a clean review mean my result is correct?
>
> No. The review is a critique written by an AI system, not a certification.
> For important work, check the data, sources and calculations yourself and
> have a qualified person review the conclusions.

## Related guides

> [card] [Review and check results](/docs/tasks/review-results)
>
> Find a task's files and check its sources and code.

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Start a task, steer the run and follow up.

> [card] [Personalization and memory](/docs/features/memory)
>
> Set preferences that shape how BioAgent works for you.
