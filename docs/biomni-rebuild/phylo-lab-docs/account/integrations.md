# Connect data sources with API keys

> Add your API key for an external data service so BioAgent can use it in your tasks, and remove it when you're done

If you already have an account with an external data or compute service, such
as OncoKB or DISGENET, you can give BioAgent your API key for it. BioAgent can then
query that service for you while it works on a task.

> [!NOTE]
>
> **External Integrations** is in Settings in every standard BioAgent
> workspace. On a dedicated enterprise deployment, it appears only if your
> administrator has turned it on, and the services listed may differ. See
> [Deployment options](/docs/deployment-options).

## Supported services

The services you can connect are listed in Settings, each with a short
description. In a standard workspace they are:

| Service | What BioAgent can use it for |
| - | - |
| **Adaptyv** | Protein characterization experiments through the Adaptyv Bio Foundry API |
| **Boltz** | Structure prediction and modeling runs through the Boltz Compute API |
| **NVIDIA NIM** | Models hosted on build.nvidia.com for biology, genomics, chemistry and general language tasks |
| **DISGENET** | Gene-disease and variant-disease associations with evidence scores |
| **OncoKB** | Annotating mutations, copy-number changes and fusions, and their clinical actionability |
| **Synapse** | Biomedical datasets in the Sage Bionetworks data repository |
| **Genomic Intelligence** | Hosted DNA sequence models for promoter, splice, enhancer, chromatin, expression and gene-structure prediction |

You get each key from the service itself, under your account there. BioAgent
Lab doesn't create keys for you.

## Add an API key

1. Select your profile picture or initials at the bottom of the left rail.
2. Select **Settings**.
3. Under **Data**, select **External Integrations**.
4. Find the service and paste your key into **Enter API key**. Select the eye
   icon to show or hide what you typed.
5. Select **Save**, or press Enter.

You see **API key saved successfully.** The box is replaced by your key with
all but its last four characters hidden, and a green tick.

If the key can't be saved, a red message under the box says why.

## What BioAgent does with your key

Once a key is saved, BioAgent uses it in your tasks in that workspace:

* BioAgent is told the service is available and how to call it.
* Your key is placed in the task's computing environment, so the code BioAgent
  runs can call the service on your behalf.

You don't have to mention the service in your message. BioAgent reaches for it
when it fits the work, and you can also ask for it by name, for example
"Annotate these variants with OncoKB".

For services that charge per run, such as Adaptyv and Boltz, BioAgent is set up
to show you the estimated cost and ask before it submits a run.

> [!TIP]
>
> Calls BioAgent makes with your key count against your account with that
> service, including its quota and any charges. Keep requests to what the task
> needs.

## Where your keys are kept

Your keys are saved to your BioAgent account, for the workspace you're in
when you save them.

* They're yours alone. Other people in your workspace or project don't see
  them, and their tasks don't use them.
* If you switch to another workspace, add the key there too.
* After you save a key, Settings only ever shows its last four characters.

## Change or remove a key

To remove a key:

1. Open **Settings** and, under **Data**, select **External Integrations**.
2. Select the bin icon next to the key.

The key is removed straight away, and the **Enter API key** box comes back.
From then on, BioAgent no longer uses the service in your tasks.

To change a key, remove it, then paste and save the new one.

## FAQs

> [accordion] Can my colleagues use my key?
>
> No. A key belongs to you, in one workspace. Tasks use the keys of the
> person who started them, so each colleague adds their own. Your keys are
> also left out of a task that other people have chatted in.

> [accordion] The service I use isn't listed. Can I add it?
>
> Only the services listed under **External Integrations** can be added
> there. For other tools, see [Connectors](/docs/features/connectors), or ask
> [support](/docs/support/customer-support) about the service you need.

> [accordion] BioAgent says my key doesn't work. What should I do?
>
> Check the key in your account with that service, create a new one if it
> has expired, then remove the old key in Settings and save the new one.

## Related guides

> [card] [Connectors](/docs/features/connectors)
>
> Connect external tools and services so the agent can use them in your tasks.

> [card] [Manage your account and usage](/docs/account/manage-account)
>
> Set your preferences and keep an eye on your usage.

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Start a task, answer BioAgent's questions and steer the run.

> [card] [Bring in your data](/docs/data/bring-in-your-data)
>
> Upload files and attach them to a task.
