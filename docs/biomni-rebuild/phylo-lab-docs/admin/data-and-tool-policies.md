# Set data and tool policies

> Decide which websites analyses can reach, which connectors people can use, who can upload data and how proprietary data is protected

Policies let admins and owners set guardrails once for the whole organization:
what analyses can reach on the internet, which outside tools the agent can use,
and what data people can bring in or send out.

> [!NOTE]
>
> Most of these controls are for Enterprise deployments, and some are turned on
> by BioAgent when your deployment is set up. Each section says when it applies.
> Connector controls are also available to Team workspace admins when connectors
> are turned on. See [Deployment options](/docs/deployment-options).

## Limit internet access

Choose which websites the analysis sandbox can reach. This applies only to
deployments where BioAgent has turned on sandbox internet filtering, typically a
dedicated deployment.

1. Open **Organization Settings → Egress** (Enterprise) or **Settings → Egress**.
2. On the **Standard** tab, turn on **Standard session egress**. Sandboxes can
   then reach only the domains on the list.
3. Type a domain in the box and select **Add**. An entry that starts with a dot,
   such as `.uniprot.org`, also covers every subdomain.
4. To add many at once, select **Bulk import**, paste URLs or domains, select
   **Preview**, then import them.
5. Select **Save egress settings**. **Saved.** confirms the change.

> [!WARNING]
>
> With **Standard session egress** off, sandboxes can reach any web address. With
> it on and an empty list, they can't reach any outside site.

### Lock down sessions with restricted data

The **Restricted** tab sets a tighter list for sessions that contain restricted
data.

1. Open the **Restricted** tab.
2. Turn on **Restricted-session egress**.
3. Add the domains those sessions may reach, then select **Save egress
   settings**.

Restricted sessions must pass both lists, so a domain that isn't also on the
standard list has no effect. With the switch off, restricted sessions use the
standard list.

## Connect company tools

Connectors let the agent use outside services, such as an in-house assay
server, through the Model Context Protocol (MCP). This applies when connectors
are turned on for your deployment.

| Workspace | Where admins manage connectors |
| - | - |
| **Team** | **Settings → Connectors** |
| **Enterprise** | **Organization Settings → MCP Servers** |

Turn on a connector's switch to offer it to everyone, or select **Add custom
connector** to add your own MCP server. Members then connect their own accounts.
Connectors you haven't turned on appear greyed out to members, with a prompt to
ask an admin. For the full steps, see
[Connectors](/docs/features/connectors#manage-connectors-for-your-organization).

## Protect proprietary structures

BioAgent can check for molecular data before it leaves a session. This
applies only when BioAgent has turned the check on for your organization. There is
no admin screen for it: ask your BioAgent contact.

When the check is on, the agent pauses before it runs code or sends an outside
request (a web or literature search, or a connector call) that contains a
molecular value. Values it looks for include SMILES and InChI strings, protein
or DNA sequences and chemical names. The scientist sees a **Proprietary data
check** or **Confidential data check** with the values it found and answers:

| Answer | What happens |
| - | - |
| **Yes, proprietary** or **Yes, confidential** | The values are blocked for the rest of the session. |
| **No, not proprietary** or **No, not confidential** | The step runs, and the session stops asking about those values. |

## Control who can upload data

> [!NOTE]
>
> Enterprise only, when BioAgent has restricted uploads for your organization.

People without upload rights see the upload buttons turned off, with the
message that your organization's admin has disabled file uploads.

1. Open **Organization Settings → Users**.
2. To see who can upload, filter by **Upload access**.
3. Select the edit icon next to a person.
4. Turn on **Allow this user to upload data**, then save.

Ask the person to refresh the app to see the change.

## Show a data policy reminder

> [!NOTE]
>
> Enterprise only. BioAgent sets this up for your deployment.

Enterprise deployments show a reminder near upload controls not to upload
prohibited data, such as PHI, payment card data, government IDs, biometric
data or export-controlled information. BioAgent can:

* Show the reminder always, only after files are added (the default) or never.
* Replace it with your company's own policy text, or make it more prominent.
* Ask people to accept your data usage policy with **I understand** when they
  enter the app.

To change any of these, contact your BioAgent representative.

## FAQs

> [accordion] A scientist says a database download fails. What should I check?
>
> If internet filtering is on, the site may not be on the allowlist. Add its
> domain under **Egress**, starting it with a dot to cover subdomains, and
> save.

> [accordion] Can members turn on a connector themselves?
>
> No. Only admins and owners can turn connectors on. Members connect their
> own accounts to connectors that are already on.

> [accordion] What happens after someone answers yes to a proprietary data check?
>
> The values stay blocked for the rest of that session: code that contains
> them won't run, and outside requests won't include them.

> [accordion] I don't see an Egress section. Why?
>
> Internet filtering isn't turned on for your deployment. Ask your BioAgent
> contact about a dedicated deployment.

## Related guides

> [card] [Connectors](/docs/features/connectors)
>
> How members connect and use connectors.

> [card] [Deployment options](/docs/deployment-options)
>
> Compare BioAgent Cloud, BioAgent Hosted and Enterprise Hosted.

> [card] [Manage people and usage](/docs/admin/people-and-usage)
>
> Change roles and set usage limits.

> [card] [Set up your team](/docs/admin/set-up-your-team)
>
> Create a Team workspace and invite colleagues.
