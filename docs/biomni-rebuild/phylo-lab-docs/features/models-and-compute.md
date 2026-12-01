> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Models and compute

> Choose a model profile and understand how BioAgent runs computational work

BioAgent separates the model that plans and reasons from the compute that runs
code, scientific tools, and larger pipelines.

## Choose a model profile

When the model selector is available, choose a profile from the composer:

| Profile | Best for | Usage |
| - | - | - |
| **Standard** | Everyday research and analysis | Lowest quota use |
| **Max** | The most demanding reasoning and multimodal work | Highest quota use |
| **Adaptive** | Letting BioAgent pick a model per task based on complexity | Depends on the model selected |

The profiles and models available to you can vary by plan and workspace.
Some workspaces also expose a **Custom** submenu with direct model choices.

You can change the profile for an existing task when the agent is idle. A busy
task keeps its current profile until that run finishes.

> [!TIP]
>
> Start with Standard or Adaptive. Put your core question and key context in
> your first message so Adaptive can pick well, or switch to Max when the task
> requires deep reasoning, image/PDF input, or a demanding scientific review.

## Computational work

BioAgent runs code in an isolated cloud workspace. It can use Python, R, and shell
tools, create files, and execute notebook cells. For larger workloads it can
start additional CPU, high-memory, or GPU machines and submit supported HPC
tools and pipelines.

Examples include:

* parallel processing across samples;
* high-memory assembly and genomics workflows;
* GPU-backed structure prediction and design; and
* versioned nf-core pipelines for common sequencing analyses.

Tasks started through BioAgent MCP can use the same supported HPC tools as tasks
started on web or desktop. This includes RFDiffusion, RFAntibody, and
RFD4-Proteina where they are enabled for your deployment. Tool availability,
account permissions, and biosecurity screening apply to every task.

You do not need to select a machine manually for ordinary work. Describe the
dataset and constraints; BioAgent chooses an execution approach and reports
long-running background activity in the task.

## Usage and concurrency

Model calls and compute both contribute to usage. A complex task can consume
more than a short question even when each begins with one message. Plan limits
and concurrent-task capacity are shown in BioAgent and vary by plan.

See the [Pricing FAQ](https://bioagent.cloud/docs/pricing-faq) for self-serve plan and billing details.
