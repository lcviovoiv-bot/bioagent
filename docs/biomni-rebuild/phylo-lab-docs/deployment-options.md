# Deployment options

> Run BioAgent on BioAgent Cloud, in a BioAgent Hosted environment of your own, or Enterprise Hosted in your own AWS account

Every BioAgent deployment has the same parts: the app and agent, the
[sandboxes](/docs/features/models-and-compute#computational-work) where the agent
runs code, your data, and the models the agent calls. The three deployment
options differ in where those parts run and who operates them.

## Choose a deployment option

Start with BioAgent Cloud, the shared platform. Move to BioAgent Hosted when your
organization needs an environment of its own, single sign-on (SSO), and control
over what sandboxes can reach on the internet. Choose Enterprise Hosted when
policy requires the app and your data to stay in your own AWS account.

| | BioAgent Cloud | BioAgent Hosted | Enterprise Hosted |
| - | - | - | - |
| **Best for** | Individuals and small teams | Organizations that want an isolated environment without operating it | Organizations that must keep the app and their data in their own cloud |
| **App and agent** | BioAgent's platform, shared by all workspaces | An AWS account that BioAgent dedicates to your organization | Your AWS account, in a VPC you provide |
| **Sandboxes and data** | On the shared platform, with data access scoped to your workspace | On a cluster, database, and file storage only your organization uses | On a cluster, database, and file storage in your account |
| **Models** | BioAgent's model providers | Amazon Bedrock, through your environment's AWS account | Amazon Bedrock in your account, or your own model gateway |
| **Sign-in** | A BioAgent account | SSO with your identity provider | SSO with your identity provider |
| **App access** | Internet | Internet, at an address of your own | Your private network only |
| **Operated by** | BioAgent | BioAgent | Your team owns the AWS account and network; BioAgent supplies releases and support |

> [!NOTE]
>
> **Before you choose**
>
> * A BioAgent Hosted environment is reached over the internet, behind a web
>   application firewall. If the app must stay off the internet, choose
>   Enterprise Hosted.
> * An Enterprise Hosted deployment is not air-gapped. It needs outbound access
>   to BioAgent's release service, a sign-in service, and your model endpoint.
> * The models, tools, and connectors available can differ between deployments.

To plan a BioAgent Hosted or Enterprise Hosted deployment,
[talk to BioAgent](https://bioagent.cloud/enterprise). For security certifications and
policies, see the [BioAgent Trust Center](https://bioagent.cloud/trust).

## BioAgent Cloud

BioAgent Cloud is the shared platform at
[bioagent.cloud](https://bioagent.cloud), where the self-serve plans run.
Sign up and start a task. BioAgent runs everything: the app, the compute, the
storage, and the updates.

> [!NOTE]
> **Interface overview:** You and other users reach one BioAgent service on a shared platform run by BioAgent. Inside it, your workspace holds your sandboxes and your data, apart from other workspaces. The service calls models run by model providers.

Everyone uses the same platform. Your sandboxes and data belong to your workspace.

Your personal workspace is private. In a Team workspace,
[project roles](/docs/features/collaboration) decide who can open each project's
tasks, files, and results. For plans and limits, see the
[Pricing FAQ](/docs/pricing-faq).

## BioAgent Hosted

BioAgent creates an environment for your organization alone and operates it for
you.

> [!NOTE]
> **Interface overview:** Your organization signs in with SSO to its own environment, hosted by BioAgent. The environment is a dedicated AWS account that holds the BioAgent app, the sandboxes, your data, and model access through Amazon Bedrock. Other customers have separate environments.

Your environment is separate from every other customer's, and BioAgent operates it.

* **Dedicated infrastructure.** The environment has its own AWS account,
  network, compute cluster, database, and file storage, in an AWS Region chosen
  with you.
* **Controlled access.** Researchers sign in through your identity provider,
  and your administrators decide which internet domains sandboxes can reach.
* **Models through Amazon Bedrock.** Model requests go through your
  environment's AWS account, not to a model provider's public API.

## Enterprise Hosted

Your organization hosts BioAgent in its own AWS account, in a VPC and private
subnets that you provide. No part of the app runs on BioAgent's infrastructure.

> [!NOTE]
> **Interface overview:** Your organization reaches BioAgent over your private network. The app, the sandboxes, your data, and model access through Amazon Bedrock or your own gateway are inside your AWS account and VPC. The deployment pulls releases from BioAgent, which is outside the account, over an outbound-only connection.

The app, the sandboxes, and your data are in your account. The deployment connects out to BioAgent for releases.

* **In your account.** The app, the agent, and the sandboxes run on Amazon EKS.
  Task history is stored in Amazon DocumentDB and files in Amazon S3.
* **Updates are pulled.** BioAgent supplies the infrastructure definition and each
  release. A pipeline in your account applies infrastructure changes, and the
  deployment pulls each release. BioAgent never connects in.
* **BioAgent access is opt-in.** By default, BioAgent has no access to your AWS
  account. If you turn on support access, BioAgent engineers can open read-only
  sessions that last up to one hour and are recorded in your AWS CloudTrail.

### What you provide

| Requirement | Details |
| - | - |
| **AWS account** | Yours, in the Region you choose. Enterprise Hosted deployments run on AWS. |
| **Network** | A VPC with private subnets in at least two Availability Zones |
| **Address** | A hostname on your domain and an AWS Certificate Manager certificate for it. Researchers reach the app at this internal address. |
| **Sign-in** | Your identity provider, connected for SSO |
| **Models** | Amazon Bedrock access in the account, or your model gateway |
| **Outbound access** | HTTPS to BioAgent's release service, the sign-in service, and your model endpoint. BioAgent reviews the exact list with your network team. |
| **Inbound access** | None from BioAgent |

## FAQs

> [accordion] Can I keep BioAgent off the internet?
>
> Only with Enterprise Hosted. A BioAgent Hosted environment is reached over the
> internet, behind a web application firewall. An Enterprise Hosted
> deployment is reached only from your private network.

> [accordion] Is an Enterprise Hosted deployment air-gapped?
>
> No. It needs outbound HTTPS access to BioAgent's release service, a sign-in
> service, and your model endpoint. BioAgent reviews the exact list with your
> network team. BioAgent never connects in.

> [accordion] Can BioAgent get into our AWS account?
>
> Not by default. If you turn on support access, BioAgent engineers can open
> read-only sessions that last up to one hour and are recorded in your AWS
> CloudTrail.

> [accordion] Are the same models and tools available in every deployment?
>
> Not always. The models, tools, and connectors available can differ between
> deployments. BioAgent Cloud uses BioAgent's model providers. BioAgent Hosted and
> Enterprise Hosted use Amazon Bedrock, and Enterprise Hosted can also use
> your own model gateway.

## Related guides

> [card] [Get started](/docs/quickstart)
>
> Start on BioAgent Cloud: create a task and work with its results.

> [card] [Models and compute](/docs/features/models-and-compute)
>
> Choose a model profile and see how computational work runs.

> [card] [Collaboration](/docs/features/collaboration)
>
> Share a project and choose what each person can do.

> [card] [Pricing FAQ](/docs/pricing-faq)
>
> See the plans and limits on BioAgent Cloud.
