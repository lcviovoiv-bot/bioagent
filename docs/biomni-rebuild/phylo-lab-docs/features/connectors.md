# Connectors

> Connect external tools and services so the agent can use them in your tasks

MCP connectors let BioAgent work with approved external tools and services
inside a task. Once you connect an account, the agent can call that service's
tools for you: opening issues, reading pull requests, updating projects, and
more.

> [!NOTE]
>
> MCP connectors are available only when they're enabled for your workspace.
> Your organization also chooses which connectors you can use.

Model Context Protocol (MCP) is an open standard for connecting AI agents to
external tools. Any compatible service your organization makes available can
be connected to BioAgent.

## See which connectors you can use

Open **Settings → Connectors** and find the **MCP Connectors** card. It lists
the connectors in your workspace's catalog. Connectors an admin hasn't enabled
are shown greyed out, so you know what to ask for.

If the list is empty, an organization admin may need to enable a connector
first. Admins can also add **custom connectors** for compatible MCP servers.
See [Manage connectors for your organization](#manage-connectors-for-your-organization).

## Connect an account

1. Open **Settings → Connectors**.
2. Under **MCP Connectors**, find the connector and select **Connect**.
3. Sign in with one of the methods below.

> [tab] OAuth
>
> A popup opens to the service's sign-in page. Approve access, and the popup
> closes on its own. The row then shows a **Connected** badge and the account
> you linked.
>
> > [!NOTE]
> **Interface overview:** Settings Connectors panel showing the MCP Connectors card with GitHub in the Connected state
>
> A connected GitHub account in the MCP Connectors card.

> [tab] Personal access token
>
> Some custom connectors ask for a token instead of a popup. Paste a personal
> access token for the service and select **Connect**. Your token is stored
> encrypted and used only to call that server's tools for you.
>
> > [!NOTE]
> **Interface overview:** Connect dialog with a Personal access token field
>
> A connector that asks for a personal access token.

You can also connect from a task. Select **+** in the message box, point to
**Connectors**, and connect the service from the list. **Manage connectors**
opens **Settings → Connectors**.

## Use connector tools in a task

Once connected, describe what you want. The agent picks the right tool. You
don't need to `@` mention anything.

```text
Open a GitHub issue in acme/genome-pipeline titled "Add a QC step"
and summarize the three most recent open issues.
```

The agent only uses connectors you've connected, and only the tools you've left
turned on.

## Choose which tools the agent can use

Each connected server offers a set of tools. You can turn any of them off.

1. On a connected row, expand **Tools**. The tools are grouped into
   **Read-only** and **Write**.
2. Turn off the switch next to any tool you don't want the agent to use.
3. If the server has changed, select **Refresh** to load the current tool list.

> [!NOTE]
> **Interface overview:** Expanded Tools panel with per-tool switches and a Refresh button

Each tool has its own switch.

> [!TIP]
>
> Want the agent to look but not touch? Turn off the **Write** tools and leave
> **Read-only** on. State the same limit in your request.

## Disconnect an account

Select **Disconnect** on a connected row. This removes your account and stops
the agent from using that server. You can reconnect at any time.

## Manage connectors for your organization

Admins and owners decide which connectors the whole organization can use. They
manage the catalog under **Settings → Connectors**.

### Turn a connector on or off

Turn on a connector's switch to make it available to your members. They then
see it under **Settings → Connectors** and can connect their own accounts. Turn
the switch off to hide it again.

> [!NOTE]
> **Interface overview:** Admin connector list with enable switches and an Add custom connector button

Admins turn connectors on and off, and add custom ones.

### Add a custom connector

You can connect any MCP server your team runs or subscribes to.

1. Select **Add custom connector**.
2. Fill in the fields in the table below.
3. Select **Add connector**.

| Field | What to enter |
| - | - |
| **Name** | How the connector appears to members, such as *My Company API*. |
| **Server URL** | The server's MCP endpoint, such as `https://mcp.example.com/mcp`. |
| **Authentication** | **OAuth (dynamic registration)**: members sign in through the server's OAuth flow. **Personal access token**: each member pastes their own token. |
| **Description / when to use (optional)** | What the connector is for and when the agent should use it. |

> [!NOTE]
> **Interface overview:** Add a custom MCP server dialog with Name, Server URL, and Authentication fields

The dialog for adding a custom MCP server.

The connector appears in the list with a **Custom** badge, ready for members to
connect.

### Remove a custom connector

Select the delete icon on a custom connector and confirm. Built-in connectors
can't be deleted, only turned off.

> [!WARNING]
>
> Deleting a custom connector removes it for the whole organization and
> disconnects every member's connection to it. This can't be undone.

## Security and privacy

| Protection | What it means |
| - | - |
| **Per-person connections** | Each person connects their own account. The agent only sees what that account can already see. |
| **Encrypted at rest** | OAuth tokens and personal access tokens are stored encrypted. |
| **Used only during your tasks** | The agent calls connector tools for you only while it works on a task you started. |
| **You stay in control** | Turn off single tools or disconnect at any time. Admins decide which connectors exist for the organization. |

Never paste a password or token for an outside service into a task message or
personal instruction. Enter it only in the connector's sign-in flow.

## FAQs

> [accordion] Can the agent see everything in my connected account?
>
> It can see only what your account can already see, and only while it works
> on a task you started. To narrow it further, turn off tools you don't want
> it to use.

> [accordion] How do I stop the agent from changing anything in a service?
>
> Expand **Tools** on the connected row and turn off the **Write** tools.
> Leave **Read-only** on. Say the same thing in your request.

> [accordion] Nothing happens when I select Connect. What's wrong?
>
> Your browser may have blocked the sign-in popup. Allow popups for this
> site, then try connecting again.

> [accordion] Why is a connector greyed out?
>
> An admin hasn't enabled it for your organization yet. Ask an admin to turn
> it on under **Settings → Connectors**.

## Related guides

> [card] [Run a task](/docs/tasks/run-a-task)
>
> Start a task and steer it while it works.

> [card] [Resources](/docs/features/resources)
>
> Point BioAgent at a database, tool, or package.

> [card] [Import from cloud storage](/docs/features/cloud-storage)
>
> Bring in files from your cloud storage accounts.

> [card] [Manage your account and usage](/docs/account/manage-account)
>
> Change your settings and check your usage.
