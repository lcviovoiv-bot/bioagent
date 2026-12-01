# Safety scientist: build a sourced safety assessment

> Turn a question about a drug target into a literature-grounded safety assessment that you have checked against its sources, reviewed and exported

This walkthrough is for safety and translational scientists who need a
literature-grounded view of a target's liabilities. You'll end up with a
report in which every claim links to its source, a critique from a second
reviewer agent, and a Word or PDF file you can pass on. Along the way you'll
use clarifying questions, source chips, the References list, Scientific Review,
**Quote** and report export.

The example uses JAK1, a well-studied public target. Swap in your own.

## 1. Ask for a sourced safety assessment

Start a task in your project with **+ Task**. Say which target you care
about, which liabilities to cover and that you want a report with sources,
then press Enter or select **Send**. Naming the evidence you trust most
(human genetics, clinical data, animal studies) helps BioAgent weigh what it
finds.

```text
Write a literature-grounded safety assessment of pharmacological JAK1
inhibition. Cover on-target liabilities by organ system, what human
genetics and clinical data show, and open questions. Cite a source for
every claim and save it as a report.
```

See [Run a task](/docs/tasks/run-a-task) and [How to prompt](/docs/how-to-prompt).

## 2. Narrow the scope when BioAgent asks

If a choice would change the result, BioAgent asks first. Its message starts
with **Before I proceed, I'd like to clarify a few things:** and lists
numbered questions, for example about indication or modality. Pick an
option for each, or select **Other** and type your own answer, then select
**Submit**. The questions fold into **Clarification answered**, which you
can open later to see what you chose.

## 3. Check each claim against its source

When the answer arrives, claims carry small source chips that show the
journal or website. Point at a chip to see the title, authors and year,
then select the entry to open the paper in a new browser tab. Start with
the claims that would change a decision, and confirm the source says what
the sentence says.

## 4. Open the full reference list

Under the answer, select the sources button (for example, **12
sources**). The **References** list shows every cited source, numbered in
the order the answer first uses it. Select an entry to open it, or select
**Copy** to copy the whole numbered list into your own notes.

See [Review and check results](/docs/tasks/review-results#check-the-sources).

## 5. Run a scientific review

Under the latest answer, select **Review**. A separate reviewer agent
critiques the assessment while a **Conducting scientific review\...** card
shows progress. The message box in this task is paused until it finishes,
so carry on in another task, or select **Stop** to cancel.

See [Scientific review](/docs/features/scientific-review).

## 6. See what holds up and what doesn't

The **Scientific Review** box appears below the answer with four tabs:
**Approach**, **Materials**, **Hallucinations** and **Limitations**. Read
**Hallucinations** first for claims the reviewer could not support, then
ask BioAgent to act on the findings.

```text
Revise the report to address the review's findings. Remove or re-source
any claim the review flagged, and mark which liabilities rest on clinical
data versus animal studies.
```

## 7. Quote a passage to dig deeper

Select the report card (**Click to view full report**) to open it beside
the chat. Select the text you want to question, then select **Quote**,
type your question and press Enter or select **Send**. BioAgent gets your
comment with the exact passage and where it sits in the report.

```text
What is the strongest human evidence for this, and does it come from
patients or healthy volunteers?
```

## 8. Export the assessment

In the report's tab, select **Export**, then **Save as Word** or **Save as
PDF**. **Save as PDF** opens your browser's print dialog, where you choose
to save as PDF. Before you share it, have a qualified person review the
conclusions.

## FAQs

> [accordion] Can I rely on the citations without opening them?
>
> No. Source chips show where a claim came from, not that the source supports
> it. Open the sources behind the claims that matter, and use Scientific
> Review as a second check, not a certification.

> [accordion] Why can't I select Review?
>
> **Review** appears only under the latest answer, once BioAgent has finished
> it. It stays unavailable while the agent is working or while another
> review for the task is running.

> [accordion] Why can't I quote text while the review runs?
>
> Quoting sends a message, and the task's message box is paused until the
> review finishes or you select **Stop**.

## Related guides

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Start a task, answer BioAgent's questions and steer the run.

> [card] [Review and check results](/docs/tasks/review-results)
>
> Check sources, read the code and export reports.

> [card] [Scientific review](/docs/features/scientific-review)
>
> Ask a second agent to critique a completed answer.

> [card] [How to prompt](/docs/how-to-prompt)
>
> Word a request so BioAgent gets it right the first time.
