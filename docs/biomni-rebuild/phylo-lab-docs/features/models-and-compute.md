# Models and compute

> Choose a model profile and understand how BioAgent runs computational work

BioAgent separates the model that plans and reasons from the compute that runs
code, scientific tools, and larger pipelines. This page explains how to pick a
model profile and what BioAgent does with heavy computational work.

> [!NOTE]
>
> The profiles and models available to you can vary by plan and workspace.

## Choose a model profile

When the model selector is available, you pick a profile in the message box.

1. In the message box, select the current profile name, such as **Standard**.
2. Choose a profile from the list.

| Profile | Best for | Usage |
| - | - | - |
| **Standard** | Everyday research and analysis | Lowest quota use |
| **Max** | The most demanding reasoning and multimodal work | Highest quota use |
| **Adaptive** | Letting BioAgent pick a model for each task | Depends on the model it picks |

Some workspaces also show a **Custom** submenu with direct model choices.

> [!TIP]
>
> Start with Standard. Move to Max when the task needs stronger reasoning,
> image or PDF input, or a difficult review.

### Change the profile of an existing task

You can change the profile of an existing task when the agent is idle. A busy
task keeps its current profile until that run finishes.

To check your usage, see [Manage your account and usage](/docs/account/manage-account).

## Computational work

BioAgent routes heavy compute across **68 HPC-accelerated scientific tools** (including `gnina` and `opengerminal` on GPU in development, plus `GROMACS` CPU and GPU in general availability) alongside managed Nextflow pipelines.

BioAgent runs code in an isolated cloud workspace. It can use Python, R, and shell
tools, create files, and run notebook cells. For larger workloads it can start
extra CPU, high-memory, or GPU machines and submit supported HPC tools and
pipelines.

Examples include:

* parallel processing across samples;
* high-memory assembly and genomics workflows;
* GPU-backed structure prediction and design; and
* versioned nf-core pipelines for common sequencing analyses.

You don't need to pick a machine for ordinary work. Describe the dataset and
your constraints. BioAgent chooses how to run it and reports long-running
background activity in the task.

### Tasks started through BioAgent MCP

Tasks started through BioAgent MCP can use the same supported HPC tools as tasks
started on web or desktop. This includes RFDiffusion, RFAntibody, and
RFD4-Proteina where they are enabled for your deployment. Tool availability,
account permissions, and biosecurity screening apply to every task.

## Let BioAgent use subagents

With subagents on, BioAgent can hand independent research, inspection and
validation work to child agents and use what they find in its answer.

1. Select your profile picture or initials at the bottom of the left rail.
2. Select **Settings**.
3. Under **Workspace**, select **Personalization**.
4. Turn on **General subagents**.

The setting is marked **Experimental** and is off until you turn it on. If you
don't see it, it isn't available in your workspace. Work done by subagents
counts toward usage like any other model call.

## Usage and concurrency

Model calls and compute both count toward usage. A complex task can use more
than a short question, even when each starts with one message. Plan limits and
concurrent-task capacity are shown in BioAgent and vary by plan.

See the [Pricing FAQ](/docs/pricing-faq) for self-serve plan and billing details.

## FAQs

> [accordion] Which profile should I start with?
>
> Start with **Standard**. Move to **Max** when the task needs stronger
> reasoning, image or PDF input, or a difficult review.

> [accordion] Can I switch profiles in the middle of a task?
>
> Yes, when the agent is idle. While a run is in progress, the task keeps its
> current profile until that run finishes.

> [accordion] Do I need to choose a machine for a large analysis?
>
> No. Describe the dataset and your constraints. BioAgent chooses how to run
> the work and can start extra CPU, high-memory, or GPU machines when needed.

> [accordion] Why did one task use more of my quota than another?
>
> Model calls and compute both count toward usage. A complex task can use
> more than a short question, even when each starts with one message.

## Related guides

> [card] [Manage your account and usage](/docs/account/manage-account)
>
> Check your usage and change your settings.

> [card] [Pricing FAQ](/docs/pricing-faq)
>
> Plans, credits, and billing for self-serve accounts.

> [card] [Pipelines](/docs/features/pipelines)
>
> Run versioned Nextflow workflows on managed compute.

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Start a task and steer it while it works.
