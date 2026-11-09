> 本页中文译文暂未完成，以下为英文原文。

> ## Documentation Index
> Fetch the complete documentation index at: https://bioagent.cloud/docs/llms.txt
> Use this file to discover all available pages before exploring further.

# MCP Connectors

> Connect external tools and services so the agent can use them in your tasks

MCP connectors let BioAgent work with approved external tools and services directly inside a task. Once you connect an account, the agent can call that service's tools on your behalf: opening issues, reading pull requests, updating projects, and more.

Model Context Protocol (MCP) is an open standard for connecting AI agents to external tools. Any compatible service that your organization makes available can be connected to BioAgent.

> [!NOTE]
>
> Connectors are set up per person. Connecting an account only lets the agent see what that account can already see—and only while it is working on a task you started.

## Available connectors

Your organization chooses which connectors are available. Open **Settings → Connectors** to see the current catalog for your workspace.

Organization admins can also add **custom connectors** for compatible MCP servers—see [For organization admins](#for-organization-admins).

> [!NOTE]
>
> If you don't see any connectors under **Settings → Connectors**, an organization admin may need to enable one first. Feature availability and the built-in connector catalog vary by workspace.

## Connecting a connector

1. Open **Settings → Connectors**.
2. Find the connector under **MCP Connectors** and click **Connect**.
3. Complete sign-in using one of the methods below.

> [tab] OAuth
>
> A popup opens to the service's sign-in page. Approve access, and the popup closes automatically. The row updates to show a **Connected** badge and the account you linked.
>
> ![Settings Connectors panel showing the MCP Connectors card with GitHub in the Connected state](https://mintcdn.com/phylo/qgDLbyvgnfIr4cVG/images/connectors-connect.png?fit=max\&auto=format\&n=qgDLbyvgnfIr4cVG\&q=85\&s=1ad2e60cc4d3d29d155b4285f3499d0b)
>
> > [!NOTE]
> >
> > If nothing happens when you click **Connect**, your browser may have blocked the popup. Allow popups for this site, then try connecting again.

> [tab] Personal access token
>
> Some custom connectors ask for a token instead of a popup. Paste a personal access token for the service and click **Connect**. Your token is stored encrypted and used only to call that server's tools on your behalf.
>
> ![Connect dialog with a Personal access token field](https://mintcdn.com/phylo/qgDLbyvgnfIr4cVG/images/connectors-pat-dialog.png?fit=max\&auto=format\&n=qgDLbyvgnfIr4cVG\&q=85\&s=1ec340832dd1b3d7b3f9e45d5d95bc3e)

## Using connector tools in a task

Once connected, just describe what you want—the agent picks the right tool automatically. You don't need to `@` mention anything.

```text theme={null}
Open a GitHub issue in acme/genome-pipeline titled "Add a QC step"
and summarize the three most recent open issues.
```

The agent only uses connectors you've connected, and only the tools you've left enabled.

## Choosing which tools the agent can use

Each connected server exposes a set of tools. Expand **Tools** on a connected row to see them, grouped into **Read-only** and **Write**. Every tool has a switch—toggle one off to stop the agent from using it.

![Expanded Tools panel with per-tool switches and a Refresh button](https://mintcdn.com/phylo/qgDLbyvgnfIr4cVG/images/connectors-tools.png?fit=max\&auto=format\&n=qgDLbyvgnfIr4cVG\&q=85\&s=f16f8dde68467cdd3047eff1557c9e40)

> [!TIP]
>
> Want the agent to look but not touch? Turn off the **Write** tools and leave **Read-only** on. State the same restriction in your request.

Click **Refresh** to re-fetch the tool list if the server has changed.

## Disconnecting

Click **Disconnect** on a connected row to remove your account and stop the agent from using that server. You can reconnect anytime.

## For organization admins

Admins and owners control which connectors the whole organization can use.

> [!NOTE]
>
> Manage the workspace connector catalog under **Settings → Connectors**.

### Enabling a connector

Toggle a connector's switch on to make it available to your members. They'll then see it under **Settings → Connectors** and can connect their own accounts. Toggle it off to hide it again.

![Admin connector list with enable switches and an Add custom connector button](https://mintcdn.com/phylo/qgDLbyvgnfIr4cVG/images/connectors-admin.png?fit=max\&auto=format\&n=qgDLbyvgnfIr4cVG\&q=85\&s=ef83a4d2498b6dd3e9c900821c2880ae)

### Adding a custom connector

Connect any MCP server your team runs or subscribes to:

1. Click **Add custom connector**.
2. Fill in the details:
   * **Name** — how the connector appears to members (e.g. *My Company API*)
   * **Server URL** — the server's MCP endpoint (e.g. `https://mcp.example.com/mcp`)
   * **Authentication** — how members sign in:
     * **OAuth (dynamic registration)** — members sign in through the server's OAuth flow
     * **Personal access token** — each member pastes their own token
   * **Description** *(optional)*
3. Click **Add connector**.

![Add a custom MCP server dialog with Name, Server URL, and Authentication fields](https://mintcdn.com/phylo/qgDLbyvgnfIr4cVG/images/connectors-add-custom.png?fit=max\&auto=format\&n=qgDLbyvgnfIr4cVG\&q=85\&s=59d505662558c319dfbf419221c93262)

The connector appears in the list with a **Custom** badge, ready for members to connect.

### Removing a custom connector

Click the delete icon on a custom connector and confirm. Built-in connectors can't be deleted—only disabled.

> [!WARNING]
>
> Deleting a custom connector removes it for the whole organization and disconnects every member's connection to it. This can't be undone.

## Security & privacy

* **Per-person connections.** Connecting is per user; the agent only ever acts with your own access.
* **Encrypted at rest.** OAuth tokens and personal access tokens are stored encrypted.
* **Used only during your tasks.** The agent calls connector tools on your behalf while working on a task you started.
* **You stay in control.** Disable individual tools or disconnect at any time. Admins control which connectors exist for the organization.

Never paste an external-service credential into a task message or personal instruction. Enter it only in the connector's credential flow.


This documentation is built and hosted on [Mintlify](https://mintlify.com), a developer documentation platform.
