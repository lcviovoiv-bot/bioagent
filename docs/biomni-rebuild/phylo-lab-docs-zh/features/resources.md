> 本页中文译文暂未完成，以下为英文原文。

> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Resources

> Point BioAgent at scientific databases, tools, and packages

Resources tell BioAgent which scientific database, tool, or software package
matters for your request. Adding a resource gives BioAgent context; sending the
request starts the work.

The Resources panel is the source of truth for the catalog available in your
workspace. It is updated more often than this guide and can vary by plan.

## Start here

Not sure a Resource is what you need? Pick the starting point that matches your
next step:

| You want to… | Start with | Where to find it |
| - | - | - |
| Follow a reusable scientific method that adapts to your files, such as a DESeq2 differential-expression workflow | **[Skill](https://bioagent.cloud/docs/features/skills-and-capabilities.md)** | **Skills** in the left navigation, or **+ → Skills** in the composer (type `+`) |
| Run an established, versioned Nextflow workflow the same way every time, such as nf-core/rnaseq | **[Pipeline](https://bioagent.cloud/docs/features/pipelines.md)** | **Pipelines** in the left navigation, when pipelines are available in your workspace |
| Point BioAgent at a specific database, tool, or package, such as PubMed | **[Resource](https://bioagent.cloud/docs/features/resources.md)** | **+ → Resources** in the composer (type `@`) |
| Give BioAgent your own data | **Files** | **+ → Upload files**, or **Select from uploaded files** |

You can combine them. For example, attach a Skill and a database Resource to
the same request, together with your files.

## Browse resources

1. In a task, select **+** in the composer and choose **Resources**, or type `@`
   in the message box.
2. Choose a section: **All**, **Database**, **Tools**, or **Package**. When
   pipelines are available in your workspace, **Pipelines** and **Modules**
   (Nextflow modules and subworkflows) appear too.
3. Search by name and select a resource. It is added to your message.
4. Say how BioAgent should use it, then send.

The sections hold:

* **Database** — scientific data sources such as PubMed, UniProt, PDB, Ensembl,
  ClinVar, GEO, Open Targets, and GWAS Catalog.
* **Tools** — managed scientific functions and HPC tools.
* **Package** — Python, R, and command-line packages available for code-based
  analysis.

To browse the catalog on its own page, select **Open resources page** at the
bottom of the panel, where shown. The page groups resources into Databases,
Tools, and Packages.

## Example: an evidence table from PubMed

Add **PubMed** from the Database section, then ask:

```text theme={null}
Search @PubMed for randomized studies published since 2022 on this intervention.
Build an evidence table with population, endpoint, effect size, and limitations.
```

When the answer arrives, open a few of the cited studies and check that each row
matches its source.

Another example, for a tool:

```text theme={null}
Use @STAR for alignment and explain the reference build and parameters before
submitting the run.
```

## Attaching a resource does not run it

A resource is context for the request. BioAgent still chooses and executes the
appropriate tool calls while working. If you require a specific method, say so
explicitly and explain any fixed parameters or validation criteria. Afterwards,
ask BioAgent which databases and tools it actually used.

> [!TIP]
>
> You usually do not need to attach common software by name. Attach a resource when
> the source or method is part of the scientific requirement.

## Managed compute and pipelines

Compute-intensive tools and nf-core pipelines run outside the ordinary analysis
workspace. BioAgent searches the current registry, reads the selected tool or
pipeline guide, submits the job, and reports completion back to the task.

Availability, versions, GPU types, and resource limits can change by plan and
workspace. Use the in-product catalog rather than a copied tool list when
planning a workflow.

To find a pipeline, open **Pipelines** in the left navigation. See
[Pipelines](https://bioagent.cloud/docs/features/pipelines.md) for guidance on preparing and reviewing a
Nextflow run.


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.
