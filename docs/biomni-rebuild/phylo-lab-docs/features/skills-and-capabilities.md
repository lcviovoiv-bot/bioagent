# Skills

> Start from a proven scientific workflow

BioAgent combines a general research agent with reusable **Skills**. Use a Skill
when you want BioAgent to follow a tested, reusable workflow instead of
improvising one.

## Start here

> [card] [Use a Skill](#use-a-skill-in-a-task)
>
> Find a workflow and attach it to a task.

> [card] [Create or adapt a Skill](#create-your-own-skill)
>
> Copy a Skill, upload a folder, or build one with BioAgent.

> [card] [Share a Skill](#share-a-skill)
>
> Share a Skill you own with your team, or submit it to Community.

### Skill, pipeline, or resource?

| You want to… | Start with | Where to find it |
| - | - | - |
| Follow a reusable scientific method that adapts to your files, such as a DESeq2 differential-expression workflow | **[Skill](/docs/features/skills-and-capabilities)** | **Skills** in the left navigation, or **+ → Skills** in the composer (type `+`) |
| Run an established, versioned Nextflow workflow the same way every time, such as nf-core/rnaseq | **[Pipeline](/docs/features/pipelines)** | **Pipelines** in the left navigation, when pipelines are available in your workspace |
| Point BioAgent at a specific database, tool, or package, such as PubMed | **[Resource](/docs/features/resources)** | **+ → Resources** in the composer (type `@`) |
| Give BioAgent your own data | **Files** | **+ → Upload files**, or **My files in BioAgent** |

You can combine them. For example, attach a Skill and a database Resource to
the same request, together with your files.

## Use a skill in a task

Attach a Skill when you know which workflow you want. Not sure which one fits?
[Browse the Skill Hub](#browse-the-skill-hub) first: search by scientific goal
and read a Skill's Overview before you use it.

1. In the message box, select **+** and choose **Skills**, or type `+` directly in
   the message box.
2. Search or browse the catalog. Skills are grouped by area, such as
   Transcriptomics, Genomics & Genetics, and Molecular Design.
3. Select a Skill. It appears as a chip above your message, usually with a
   starter prompt you can edit.
4. Describe your data and goal, add or select your files, and send.

> [!NOTE]
> **Interface overview:** The message box's + menu with Upload files, Resources, Skills, and Connectors options

The + menu opens the Skills panel.

> [!NOTE]
> **Interface overview:** The Skills panel with a search box, category list, and skill cards

Search or browse Skills by category.

> [!NOTE]
> **Interface overview:** The message box with the adme-ml-modeling skill attached as a chip above an editable starter prompt

The selected Skill sits above your message as a chip, with an editable starter prompt.

For example, with a differential-expression Skill attached:

```text
Using the attached Skill, compare treated and control samples in @counts.csv
using the sample groups in @metadata.csv. Show me the design, contrast, and
filtering choices before running anything.
```

BioAgent reads the attached Skill when it starts that turn and follows its
workflow together with your request. If you asked to see choices first, check
them before you approve the work. To confirm which Skill and steps were used,
ask BioAgent in a follow-up or compare its plan with the Skill's Overview.

### Explicit and implicit use

You can name a Skill, or let BioAgent pick one:

| Use | Example request |
| - | - |
| **Explicit** — you name the Skill | “Use `cis-eqtl-analysis` with these files.” |
| **Implicit** — BioAgent picks the Skill | “I have genotype, expression, and covariate files. Help me run a cis-eQTL analysis.” |

Attaching a Skill from the panel works like naming it. For implicit use, BioAgent
matches your request against each Skill's name and description. The
description usually decides the match, so say clearly what the Skill is for.

> [!NOTE]
> **Interface overview:** Explicit use attaches a chosen Skill as a chip in the message box; implicit use lets BioAgent match the request with Skill descriptions.

Two ways a Skill joins your task.

> [!TIP]
>
> Attach only the Skills the current task needs: extra instructions use up context
> and can pull the analysis in conflicting directions. You can attach several
> Skills, and your prompt can limit BioAgent to specific ones or ask it to skip an
> optional step.

## Browse the Skill Hub

Select **Skills** in the left rail to see every Skill available to you. Search
by name or keyword, filter by category, or filter by source:

| Source | What it shows |
| - | - |
| **Mine** | Skills you created or copied. |
| **BioAgent** | Skills curated by BioAgent. |
| **Team** | Skills shared in your organization. |
| **Community** | Skills published by other BioAgent users. |
| **Shared with Me** | Skills someone shared with you directly. Shown in organization workspaces when you have any. |

Each card says what the Skill is for and when it was last updated. **New skill**
(top right) starts your own.

> [!NOTE]
> **Interface overview:** The Skill Hub with a search box, source filters, and cards for curated skills such as bulk-omics-clustering and flow-cytometry-analysis

The Skill Hub, filtered to Skills curated by BioAgent.

> [!NOTE]
> **Interface overview:** Skill Hub sources Mine, BioAgent, Team and Community, with Overview, Files, Open in chat and Copy skill actions.

Where Skills come from, and what you can do with one.

### Inspect and copy a skill

Select any card to open the Skill and see exactly what BioAgent will follow:

* **Overview** shows the primary markdown, the guidance BioAgent loads.
* **Files** lists the whole package: `SKILL.md`, references, scripts, and
  examples.
* **More (⋯) → Open in chat** starts a task with the Skill attached.
* **More (⋯) → Copy skill** creates your own editable version of a BioAgent,
  Team, or Community Skill. It is the quickest way to adapt a curated Skill to
  your lab's conventions. It isn't shown for Skills you already own.

> [!NOTE]
> **Interface overview:** A skill detail page for coexpression-network with Overview and Files tabs, package files listed, and a menu showing Open in chat and Copy skill

A Skill's detail page, with the Files tab and the More menu open.

## Auto-attach skills to a project

Project admins can attach Skills automatically to the first message of every new
task in a project. This is useful when a team always works with the same
workflow.

1. Select the gear next to the project name and choose **Project settings**, or
   open **Settings → Projects** and select the project.
2. Scroll to **Auto attached skills** and select **Add auto attached skill**.
3. Choose the Skills. Changes save automatically.

Project settings are captured when a task is created, so changes apply to new
tasks only, not existing conversations. Members can still add other Skills inside
a task.

> [!NOTE]
> **Interface overview:** The Auto attached skills section of project settings with an Add auto attached skill button

Auto attached skills in project settings.

> [!NOTE]
> **Interface overview:** Project admins set auto-attached Skills for new tasks; existing tasks keep the Skills they started with.

Auto-attached Skills apply to new tasks only.

## What a skill is

A Skill is a generalizable, flexible set of instructions for the agent: a
packaged workflow for a specific type of work. Skills range in scope from a
single narrow step to a full end-to-end analysis.

```text
cis-eqtl-analysis/
├─ SKILL.md
├─ references/
├─ scripts/
├─ examples/
└─ templates/
```

* **`SKILL.md` is the entry point.** It names the Skill, says when to use it, and
  tells the agent what to do. It is the only required file.
* **Supporting files are optional.** References hold detailed methods and
  literature, scripts handle small deterministic steps such as validation or
  file conversion, and examples and templates show the expected output.
* **The name and description decide when it is used.** BioAgent sees each Skill's
  name and description, then loads the full instructions when your request
  matches. The description carries most of the signal, so write it carefully.
* **Your Skills are private by default.** Skills you create, upload, or copy are
  visible only to you until you share them with your team or submit them for
  Community publication. See the [privacy policy](https://bioagent.cloud/privacy) for
  how BioAgent handles your data.

> [!NOTE]
> **Interface overview:** A Skill folder with required SKILL.md and optional references, scripts, examples and templates; BioAgent scans descriptions, loads the matching Skill and opens supporting files when needed.

What's inside a Skill, and how BioAgent uses it.

## Create your own skill

In the Skill Hub, select **New skill**. You have three starting points:

* **Create with BioAgent** builds the Skill in conversation with the agent.
  Best for new workflows.
* **Upload skill** brings in an existing Skill folder: `SKILL.md` plus any
  supporting files.
* **Copy skill**, on the detail page of a BioAgent, Team, or Community Skill,
  gives you an editable version to adapt.

> [!NOTE]
> **Interface overview:** The New skill button open, showing Upload skill and Create with BioAgent

The New skill menu.

### Build it in stages, then create it

Settle the plan before anything is written. BioAgent builds its own Skills with
these four prompts to BioAgent:

1. **Define the task.** Ask BioAgent to describe the scientific task, its use
   cases and boundaries, and how it differs from related Skills. Add “Do not
   create the skill yet.”
2. **Agree on the contract.** Have it propose required inputs, expected outputs,
   assumptions, when to ask you for clarification, and when to stop.
3. **Choose the methods.** Ask it to review the available tools and literature,
   then name the approved methods, parameters, and any licensing limits.
4. **Create, then test.** Only now ask it to create the Skill, then
   [test it](#test-before-you-rely-on-it). Refine over several sessions rather
   than one long one.

> [!NOTE]
> **Interface overview:** Create with BioAgent, upload or copy a Skill, then define the task, agree on inputs and outputs, choose methods, create and test.

Three ways to start, then four stages to build.

### What a scientific skill should standardize

Aim to reduce improvisation and make consequential choices visible.

| Area | What to standardize |
| - | - |
| **Scope** | The analyses it supports and the inputs it requires. |
| **Methods** | Valid methods and tools, and the choices a scientist must make. |
| **Checks** | Checks before running, and stop conditions for bad data. |
| **Reporting** | Outputs, parameters, provenance, and limitations. |

## Test before you rely on it

> [!NOTE]
> **Interface overview:** Standardize scope, methods, checks and reporting; test routing, execution and scientific correctness, with optional scientific review at extra credit cost.

What to standardize, and how to test it.

| Test | What to check |
| - | - |
| **Routing** | Explicit and implicit requests activate the Skill, including vague ones. Adjacent requests, such as raw reads for an eQTL Skill, do not. |
| **Execution** | A small valid dataset reaches the expected outputs. Invalid inputs, such as mismatched sample IDs or missing covariates, make the Skill stop instead of improvising. |
| **Scientific correctness** | Results match an approved reference run, a known positive signal and a negative control behave as expected, and repeated runs agree where they should. |

BioAgent can generate synthetic test data and help design the tests. For
substantial work, turn on **Auto scientific review** (**Settings →
Personalization**) so a second agent audits the approach. It uses extra credits.
See [Scientific review](/docs/features/scientific-review).

### Quick tips

* Keep the first version narrowly scoped, and widen it only once it works
  reliably.
* Write the description with positive and negative boundaries: it is the main
  signal BioAgent uses to decide when the Skill applies.
* State parameters in `SKILL.md`, report them in outputs, and turn each failure
  into a new test case.
* Record the Skill version with each analysis, and retest before using a revised
  Skill broadly.

## Share a skill

Skills you create, upload, or copy start private. To share a Skill you own, open
it in the Skill Hub and select **More (⋯)**:

* **Share with team** (in team workspaces) makes it available to your team
  right away. In organization workspaces this reads **Share with
  organization**, and **Share with specific users** is also available.
* **Make private** stops sharing it.
* **Publish skill** asks BioAgent to review it for **Community**. The Skill shows
  **Publish pending** until the review finishes, then **Published** or **Publish
  rejected**. **Cancel** withdraws a pending or rejected request. Community
  publishing isn't available in organization workspaces.
* After it is published, your edits stay in your own draft. **Republish** submits
  them for a new review, and **Unpublish** removes the Skill from Community.

**Copy skill** gives you a separate copy that you own. Changes to the original
don't update your copy.

## Skills or pipelines?

| | Skill | Pipeline |
| - | - | - |
| **Behavior** | Guided and exploratory: the agent decides the steps | Deterministic and repeatable: same input, same output |
| **Use when** | The right path depends on context, the work is exploratory, or inputs vary and need interpretation | The steps are established, execution must be consistent, or samples run in parallel at scale |

They work best together: a Skill can prepare, launch, and check a
[pipeline](/docs/features/pipelines) run. When a Skill keeps taking the same path,
harden that path into a pipeline and have the Skill call it.

> [!NOTE]
> **Interface overview:** Skills adapt to context, pipelines repeat established steps at scale, and a Skill can launch a pipeline and check its results.

Skills adapt; pipelines repeat. A Skill can launch a pipeline and check its results.

## FAQs

> [accordion] Can I attach more than one skill to a task?
>
> Yes. You can attach several skills, and your prompt can limit BioAgent to
> specific ones or ask it to skip an optional step. Attach only the skills
> the task needs: extra instructions use up context and can pull the analysis
> in different directions.

> [accordion] How do I know which skill BioAgent used?
>
> Ask BioAgent in a follow-up, or compare its plan with the skill's
> **Overview** in the Skill Hub.

> [accordion] Who can see the skills I create?
>
> Only you, until you share them. Skills you create, upload, or copy start
> private. Use **More (⋯)** on the skill to share it with your team or submit
> it to **Community**.

> [accordion] If I copy a skill, will I get updates to the original?
>
> No. **Copy skill** gives you a separate copy that you own. Changes to the
> original don't update your copy.

> [accordion] Will auto-attached skills change my existing tasks?
>
> No. Project settings are captured when a task is created, so auto-attached
> skills apply to new tasks only.

## Related guides

> [card] [Pipelines](/docs/features/pipelines)
>
> Run versioned Nextflow workflows the same way every time.

> [card] [Resources](/docs/features/resources)
>
> Databases, tools, and packages to add to a request.

> [card] [How to prompt](/docs/how-to-prompt)
>
> Add the context and constraints a workflow needs.

> [card] [Scientific review](/docs/features/scientific-review)
>
> Have a second agent audit the approach.
