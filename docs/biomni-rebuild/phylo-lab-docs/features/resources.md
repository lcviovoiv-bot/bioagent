# Resources

> Point BioAgent at scientific databases, tools, and packages

Resources tell BioAgent which scientific database, tool or software package
matters for your request. Adding a resource gives BioAgent context; sending the
request starts the work.

> [!NOTE]
>
> The Resources panel is the source of truth for the catalog in your workspace.
> It's updated more often than this guide and can vary by plan.

## Choose a starting point

Not sure a resource is what you need? Pick the starting point that matches
your next step:

| You want to… | Start with | Where to find it |
| - | - | - |
| Follow a reusable scientific method that adapts to your files, such as a DESeq2 differential-expression workflow | **[Skill](/docs/features/skills-and-capabilities)** | **Skills** in the left navigation, or **+ → Skills** in the composer (type `+`) |
| Run an established, versioned Nextflow workflow the same way every time, such as nf-core/rnaseq | **[Pipeline](/docs/features/pipelines)** | **Pipelines** in the left navigation, when pipelines are available in your workspace |
| Point BioAgent at a specific database, tool, or package, such as PubMed | **[Resource](/docs/features/resources)** | **+ → Resources** in the composer (type `@`) |
| Give BioAgent your own data | **Files** | **+ → Upload files**, or **My files in BioAgent** |

You can combine them. For example, attach a Skill and a database Resource to
the same request, together with your files.

## Browse resources

1. In a task, select **+** in the message box and choose **Resources**, or type `@`
   in the message box.
2. Choose a section: **All**, **Database**, **Tools** or **Package**.
3. Search by name and select a resource. It's added to your message.
4. Say how BioAgent should use it, then send.

| Section | What it holds |
| - | - |
| **Database** | Scientific data sources such as PubMed, UniProt, PDB, Ensembl, ClinVar, GEO, Open Targets and GWAS Catalog |
| **Tools** | Managed scientific functions and HPC tools |
| **Package** | Python, R and command-line packages for code-based analysis |
| **Pipelines** and **Modules** | Nextflow pipelines, modules and subworkflows. These sections appear only when pipelines are available in your workspace. |

### Browse the whole catalog

To see the catalog on its own page, add `/resources` to the end of your BioAgent
Lab web address. The page groups resources into Databases, Tools and Packages.
A rotating tip above the message box sometimes links there too.

## Use a resource in a request

Add **PubMed** from the **Database** section, then ask:

```text
Search @PubMed for randomized studies published since 2022 on this intervention.
Build an evidence table with population, endpoint, effect size, and limitations.
```

When the answer arrives, open a few of the cited studies and check that each row
matches its source.

Another example, for a tool:

```text
Use @STAR for alignment and explain the reference build and parameters before
submitting the run.
```

## What attaching a resource does

A resource is context for the request. Attaching it does not run it: BioAgent
still chooses and runs the right tool calls while it works. If you require a
specific method, say so explicitly and explain any fixed parameters or
validation criteria. Afterwards, ask BioAgent which databases and tools it
actually used.

> [!TIP]
>
> You usually don't need to attach common software by name. Attach a resource
> when the source or method is part of the scientific requirement.

## Managed compute and pipelines

Compute-intensive tools and nf-core pipelines run outside the ordinary analysis
workspace. BioAgent searches the current registry, reads the selected tool or
pipeline guide, submits the job, and reports completion back to the task.

Availability, versions, GPU types and resource limits can change by plan and
workspace. Use the in-product catalog rather than a copied tool list when you
plan a workflow.

To find a pipeline, open **Pipelines** in the left navigation. See
[Pipelines](/docs/features/pipelines) for how to prepare and review a Nextflow run.

## FAQs

> [accordion] If I attach a database, will BioAgent definitely use it?
>
> Not necessarily. A resource is context, not a command. If the method or
> source matters, say so in your message, then ask BioAgent afterwards which
> databases and tools it actually used.

> [accordion] Do I need to attach common packages by name?
>
> Usually not. Attach a resource when the source or method is part of the
> scientific requirement.

> [accordion] Why don't I see a tool or database mentioned elsewhere?
>
> The catalog can vary by plan and workspace, and it's updated more often
> than this guide. The Resources panel shows what's available to you.

> [accordion] Why don't I see the Pipelines and Modules sections?
>
> They appear only when pipelines are available in your workspace.

## Related guides

> [card] [Skills](/docs/features/skills-and-capabilities)
>
> Follow reusable scientific methods that adapt to your files.

> [card] [Pipelines](/docs/features/pipelines)
>
> Run versioned Nextflow workflows and review the results.

> [card] [How to prompt](/docs/how-to-prompt)
>
> Write requests BioAgent can act on the first time.

> [card] [Models and compute](/docs/features/models-and-compute)
>
> Choose a model profile and see how BioAgent runs computational work.
