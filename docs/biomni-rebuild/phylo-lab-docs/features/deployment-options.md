> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# Deployment Options

> How BioAgent is delivered, what runs where, and what is not offered yet

BioAgent is delivered as a hosted service. You open [bioagent.cloud](https://bioagent.cloud) in a browser, sign in, create a project, and start a task. There is no application to install, no server for your team to operate, and no cluster to size before your first analysis.

This page describes that delivery model, so you can plan network access, procurement, and data governance around what the product actually provides.

## The hosted service is the only delivery model today

Everything in this documentation assumes the hosted service: the web app, the API on the same origin, and the compute the agent uses behind it. Your account, project files, and results live in that service under your organization.

Self-managed deployment is **not available today**. That means there is no installer, container image, Helm chart, or license key for running BioAgent on infrastructure you control, whether on-premises or in your own cloud account. There is also no self-serve way to request one, and no offline or air-gapped mode: the agent depends on hosted models and managed compute, so a task cannot run on a disconnected machine.

If your institution must evaluate an on-premises or single-tenant arrangement, contact [customer support](/docs/support/customer-support). Any such arrangement is handled under a signed agreement rather than through the product, and this guide does not promise an entry point that does not exist.

## What runs where

| Layer | Where it runs | What you do |
| - | - | - |
| Web app | Your browser, at `bioagent.cloud` | Sign in and work in a project |
| Agent | Hosted | Describe the task and review replies |
| Analysis workspace | An isolated remote workspace | Attach files with `@`, read outputs |
| Heavy compute | Managed CPU, high-memory, GPU and supported HPC capacity | Ask for the run; BioAgent submits it |
| Project drive | Hosted, scoped to your organization | Upload, organize, download |

You do not choose a machine, region, or image for ordinary work. Describe the data and the constraints, and BioAgent picks an execution approach and reports long-running background activity in the task. Resources that are compute-intensive — GPU structure work, supported HPC tools, versioned Nextflow pipelines — run outside the ordinary workspace and are submitted for you. See [Models & Compute](/docs/features/models-and-compute) for how that separation works.

Availability is not uniform. GPU types, HPC tools, pipelines, and model profiles can vary by plan and workspace, and the in-product catalog is always more current than a page like this one. Use [Resources](/docs/features/resources) to confirm what a workspace actually offers before you plan around it.

## Accounts, access, and the API

A workspace belongs to an organization, and members of that organization can share projects. Personal work stays private unless you share the project. See [Collaboration](/docs/features/collaboration) for invites and sharing, and [Projects & Drive](/docs/features/projects-and-drive) for how files and tasks are grouped.

The [API](/docs/api/quickstart) targets the same hosted service with an API key. Point clients at the documented base URL; if your organization was issued a different address under an enterprise agreement, use the one you were given at onboarding. See [Authentication](/docs/api/authentication) for keys and scopes.

Your data is not shared with other customers, and you can download or delete files at any time. For retention, size limits, and security questions, see the [FAQ](/docs/faq).

## What this means for planning

Before a rollout, confirm the four things the hosted model implies:

* **Network** — users need browser access to `bioagent.cloud`; API clients need egress to the same host.
* **Data governance** — analysis happens on hosted infrastructure, so review the [FAQ](/docs/faq) and your own policy before uploading sensitive or restricted data.
* **Identity** — accounts are created and managed in the service; plan who owns the organization and who invites members.
* **Workload fit** — check that the tools and compute classes you need are enabled for your workspace, and ask before assuming a GPU or a pipeline is available.

Pricing, plan limits, and concurrency are described on the [Pricing FAQ](/docs/pricing-faq) rather than repeated here, because they change independently of the product surface.
