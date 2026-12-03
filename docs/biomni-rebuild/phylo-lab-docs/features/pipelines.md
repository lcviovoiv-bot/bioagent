# Pipelines

> Prepare, run, and review scientific workflows with Nextflow

Pipelines run a defined series of analysis steps across samples. BioAgent helps
you prepare the inputs and read the results, while **Nextflow** runs the
workflow on managed cloud compute.

> [!NOTE]
>
> On BioAgent Cloud, Pipelines is on for everyone. On dedicated and enterprise
> deployments, it depends on your workspace.

## Find a pipeline

BioAgent supports selected versioned pipelines from the
[nf-core community](https://nf-co.re/) and compatible custom Nextflow
workflows.

1. Select **Pipelines** in the left navigation.
2. On the **Pipelines** tab, choose a curated pipeline, for example for
   RNA-seq, single-cell or variant calling.
3. Check its **Required inputs**, **Generated outputs** and
   **Pipeline topology**.
4. Select **Run this pipeline**. A new task opens with the pipeline attached
   and a prompt ready to send.

The **Modules** tab lists the modules and subworkflows you can combine into
your own pipeline. You can also start from a pipeline example under
**Explore BioAgent Capabilities** when you start a new task.

## Prepare a run

1. In a task, select **+** and choose **Resources**.
2. Select **Pipelines**, then the pipeline you want.
3. Reference your input files with `@`.
4. Ask BioAgent to check the inputs and the configuration before it starts.

For example:

```text
Prepare an nf-core/rnaseq run for these files. Check sample matching and
parameters, then show me the configuration before starting.
```

Before launch, check that:

* the pipeline matches your analysis;
* samples and metadata are correct; and
* references and parameters fit your study.

### Use a custom workflow

You can also bring your own workflow. Upload its `main.nf`, any modules or
config files it needs, and your input data, then ask BioAgent to check the files
and explain the workflow's expected inputs and outputs.

To turn an analysis you explored in a task into a pipeline, ask BioAgent to
"turn this analysis into a Nextflow pipeline". Or, in **Pipelines**, select
**Build a custom pipeline**, or open one of the skills under
**Build with Nextflow skills**.

## Monitor the run

When a run starts, its progress view opens in the task. You can also open the
**Compute** panel, go to **Runs** and select **View progress**. There you can
follow:

* overall and process-level progress;
* logs and error details; and
* reports and outputs when they're ready.

From **Runs** you can also cancel a run or resume a stopped one.

If a run fails, ask BioAgent to explain the error and suggest a next step. You
may be able to resume the completed work, or you may need to correct the
inputs and run again.

## Review the outputs

Review completed outputs alongside the scientific results. Run details and
output lineage help you see which process produced a file. Keep the pipeline
version, inputs, references, and parameters with your analysis.

Check that the method and parameters fit your research question. Validate new
or changed workflows on representative data. BioAgent can help prepare and
interpret a run, but you remain responsible for reviewing the method and the
results.

## Try a test run

To explore the run lifecycle without your own sequencing files, ask BioAgent to
use the `nf-core/rnaseq` test profile:

```text
Run nf-core/rnaseq with its test profile. Show me the configuration before
launching, then summarize the run and outputs.
```

## About Nextflow and nf-core

[Nextflow](https://www.nextflow.io/) is an open-source workflow system developed
by [Seqera](https://seqera.io/) and its contributor community. BioAgent supports
Nextflow and selected [nf-core](https://nf-co.re/) pipelines. BioAgent is an independent product and is not affiliated with, sponsored by, or endorsed
by Seqera or nf-core.

## FAQs

> [accordion] Why don't I see Pipelines in the left navigation?
>
> On BioAgent Cloud, Pipelines is on for everyone. On dedicated and enterprise
> deployments, it depends on your workspace. To ask about access,
> [contact support](/docs/support/customer-support).

> [accordion] Can I run my own Nextflow workflow?
>
> Yes. Include its `main.nf`, any modules or config files it needs, and your
> input data. Ask BioAgent to check the files and explain the expected inputs
> and outputs before you run it.

> [accordion] My run failed. What should I do?
>
> Ask BioAgent to explain the error and suggest a next step. You may be able to
> resume the completed work, or you may need to correct the inputs and run
> again.

> [accordion] Can I try a pipeline without my own data?
>
> Yes. Ask BioAgent to run `nf-core/rnaseq` with its test profile. See
> [Try a test run](#try-a-test-run).

## Related guides

> [card] [Skills](/docs/features/skills-and-capabilities)
>
> Follow a reusable workflow that adapts to your files.

> [card] [Models and compute](/docs/features/models-and-compute)
>
> See how BioAgent runs larger computational work.

> [card] [Resources](/docs/features/resources)
>
> Add a database, tool, or package to a request.

> [card] [Review and check results](/docs/tasks/review-results)
>
> Find a task's files and check its sources and code.
