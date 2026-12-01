# How to prompt

> Give BioAgent a clear scientific goal, the right inputs, and useful constraints

You don't need to write a formal protocol before you start. A strong request
makes the scientific goal and the evidence clear, then lets BioAgent plan how to
do the work. Use this page when you write a new request or when a result
missed the point.

## Start with the outcome

Say what you need to learn, decide or deliver.

> [tab] Too broad
>
> ```text
> Analyze my data.
> ```

> [tab] Actionable
>
> ```text
> Identify genes that differ between treatment and control in @counts.csv,
> then create a ranked result table and a publication-ready volcano plot.
> ```

## Include the experimental context

Add the details that change the method or how to read the result:

| Detail | Examples |
| - | - |
| **Biology** | Organism, reference build, assay, tissue or cell type |
| **Design** | Cohort definitions, controls, replicates, batch structure |
| **Data** | Units, what each column means, how missing values are marked |
| **Question** | The primary endpoint or research question |
| **Purpose** | Whether the work is exploratory, confirmatory or for publication |

```text
These are paired tumor and adjacent-normal RNA-seq samples from 12 patients.
Patient ID is the blocking variable in @metadata.csv. Use GRCh38 annotations and
report both effect size and adjusted p-value.
```

## Attach or mention the evidence

1. Select **+** to add files, folders, cloud imports, skills, resources or
   connectors.
2. Or type in the message box: `@` searches files and scientific resources,
   and `+` searches skills.

Don't rely on a file name alone when the file's structure is unclear. Say
which sheet, columns, groups or identifiers matter. For all the ways to add
data, see [Bring in your data](/docs/data/bring-in-your-data).

## State constraints without over-specifying

Name a method only when the science requires it. Otherwise, state the
constraint and ask BioAgent to choose the method and explain why.

```text
Use a method appropriate for paired count data. Before running it, explain the
design formula, filtering rule, and multiple-testing correction you chose.
```

Useful constraints include:

* Methods you require or rule out
* Quality thresholds and inclusion criteria
* Limits on resources or run time
* Databases or date ranges to search
* Output format, size and file names
* Citation or reproducibility needs

## Ask for outputs you can check

Ask for the files you need to audit the work or carry it on:

```text
Return the full result table as CSV, the analysis notebook, SVG and PNG versions
of each figure, and a short README describing inputs, software, parameters, and
output files.
```

For literature or database research, ask for linked sources next to the
claims they support. For data analysis, ask BioAgent to keep what it observed
apart from how it interprets it.

## Refine in follow-up messages

Keep related changes in the same task, so BioAgent can use the conversation and
the files it already made.

```text
The plot is correct, but label only the ten genes with the smallest adjusted
p-values and increase the axis-label size. Do not rerun the statistical model.
```

If the goal changes a lot, start a new task. Each analysis then keeps its own
evidence, assumptions and results, which makes it easier to review.

## When you're unsure what to ask

Ask BioAgent what it still needs to know before it acts:

```text
I want to test changes across three timepoints in this RNA-seq experiment. Read
@metadata.csv and tell me what design details you still need before choosing a
model. Do not run the analysis yet.
```

For high-impact conclusions, end with a clear request to verify the work, and
run a [Scientific review](/docs/features/scientific-review).

## FAQs

> [accordion] Do I have to tell BioAgent which method to use?
>
> Only when the science requires a specific method. Otherwise, state the
> constraint, such as "paired count data", and ask BioAgent to choose a method
> and explain why before it runs it.

> [accordion] Should I keep refining in the same task or start a new one?
>
> Keep refinements of the same result in the same task, so BioAgent can use the
> conversation and its files. If the goal changes a lot, start a new task.

> [accordion] How do I point BioAgent at a specific file or database?
>
> Type `@` in the message box to search your files and scientific resources,
> or select **+** to attach them. Then say which sheet, columns or
> identifiers matter.

> [accordion] What if I don't know what details BioAgent needs?
>
> Ask it. Tell BioAgent to read your files and list the details it still needs,
> and not to run the analysis yet. BioAgent also asks clarifying questions when
> your message leaves an important choice open. See
> [Run a task](/docs/tasks/run-a-task#answer-clarifying-questions).

## Related guides

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Answer BioAgent's questions, approve its plan and steer the run.

> [card] [Bring in your data](/docs/data/bring-in-your-data)
>
> Upload files and attach them to a task.

> [card] [Skills](/docs/features/skills-and-capabilities)
>
> Start from a reusable scientific workflow.

> [card] [Scientific review](/docs/features/scientific-review)
>
> Ask a second agent to critique a finished answer.
