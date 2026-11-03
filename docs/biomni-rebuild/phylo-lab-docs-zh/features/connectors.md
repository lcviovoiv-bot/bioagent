# MCP Connectors

> 连接外部工具和服务，使 agent 能在你的任务中使用它们

MCP connectors 让 Biomni Lab 在任务中直接使用已批准的外部工具和服务。连接账户后，agent 可以代你调用该服务的工具：创建 issue、读取 pull request、更新项目等。

Model Context Protocol (MCP) 是一个连接 AI agent 与外部工具的开放标准。你的组织提供的任何兼容服务都可以连接到 Biomni Lab。

> [!NOTE]
>
> Connector 按个人设置。连接一个账户仅允许 agent 查看该账户已能查看的内容——且仅在你启动的任务中工作时有效。

## 可用的 connectors

你的组织决定哪些 connectors 可用。打开 **Settings → Connectors** 查看工作区的当前目录。

组织管理员还可以为兼容的 MCP 服务器添加 **自定义 connector**——参阅[面向组织管理员](#for-organization-admins)。

> [!NOTE]
>
> 如果在 **Settings → Connectors** 下没有看到任何 connector，可能需要组织管理员先启用一个。功能可用性和内置 connector 目录因工作区而异。

## 连接 connector

1. 打开 **Settings → Connectors**。
2. 在 **MCP Connectors** 下找到 connector 并点击 **Connect**。
3. 使用以下方式之一完成登录。

> [tab] OAuth
>
> 会弹出一个窗口跳转到服务的登录页面。授权访问后，弹出窗口会自动关闭。该行会更新为 **Connected** 徽章并显示你关联的账户。
>
> ![Settings Connectors 面板，显示 MCP Connectors 卡片，GitHub 处于 Connected 状态](https://mintcdn.com/phylo/qgDLbyvgnfIr4cVG/images/connectors-connect.png?fit=max\&auto=format\&n=qgDLbyvgnfIr4cVG\&q=85\&s=1ad2e60cc4d3d29d155b4285f3499d0b)
>
> > [!NOTE]
> >
> > 如果点击 **Connect** 后没有反应，可能是浏览器拦截了弹出窗口。允许此站点的弹出窗口，然后重新尝试连接。

> [tab] Personal access token
>
> 某些自定义 connector 要求输入 token 而非弹出窗口。粘贴该服务的 personal access token 并点击 **Connect**。你的 token 会加密存储，仅用于代你调用该服务器的工具。
>
> ![Connect 对话框，包含 Personal access token 输入框](https://mintcdn.com/phylo/qgDLbyvgnfIr4cVG/images/connectors-pat-dialog.png?fit=max\&auto=format\&n=qgDLbyvgnfIr4cVG\&q=85\&s=1ec340832dd1b3d7b3f9e45d5d95bc3e)

## 在任务中使用 connector 工具

连接后，只需描述你的需求——agent 会自动选择合适的工具。你不需要 `@` 提及任何东西。

```text theme={null}
Open a GitHub issue in acme/genome-pipeline titled "Add a QC step"
and summarize the three most recent open issues.
```

agent 仅使用你已连接的 connector，且仅使用你保持启用的工具。

## 选择 agent 可以使用的工具

每个已连接的服务器会暴露一组工具。在已连接的行上展开 **Tools** 可以查看它们，按 **Read-only** 和 **Write** 分组。每个工具都有开关——关闭某个工具可阻止 agent 使用它。

![展开的 Tools 面板，包含每个工具的开关和 Refresh 按钮](https://mintcdn.com/phylo/qgDLbyvgnfIr4cVG/images/connectors-tools.png?fit=max\&auto=format\&n=qgDLbyvgnfIr4cVG\&q=85\&s=f16f8dde68467cdd3047eff1557c9e40)

> [!TIP]
>
> 希望 agent 只看不动？关闭 **Write** 工具，保留 **Read-only** 开启。在你的请求中也声明相同的限制。

点击 **Refresh** 可重新获取工具列表（当服务器有变更时）。

## 断开连接

在已连接的行上点击 **Disconnect** 可移除你的账户并阻止 agent 使用该服务器。你可以随时重新连接。

## 面向组织管理员

管理员和所有者控制整个组织可以使用哪些 connector。

> [!NOTE]
>
> 在 **Settings → Connectors** 下管理工作区 connector 目录。

### 启用 connector

打开 connector 的开关即可向成员提供该 connector。他们将随后在 **Settings → Connectors** 下看到它，并可以连接自己的账户。关闭开关则再次隐藏它。

![管理员 connector 列表，包含启用开关和 Add custom connector 按钮](https://mintcdn.com/phylo/qgDLbyvgnfIr4cVG/images/connectors-admin.png?fit=max\&auto=format\&n=qgDLbyvgnfIr4cVG\&q=85\&s=ef83a4d2498b6dd3e9c900821c2880ae)

### 添加自定义 connector

连接你的团队运行或订阅的任何 MCP 服务器：

1. 点击 **Add custom connector**。
2. 填写详细信息：
   * **Name** — connector 向成员显示的名称（例如 *My Company API*）
   * **Server URL** — 服务器的 MCP endpoint（例如 `https://mcp.example.com/mcp`）
   * **Authentication** — 成员的登录方式：
     * **OAuth (dynamic registration)** — 成员通过服务器的 OAuth 流程登录
     * **Personal access token** — 每位成员粘贴自己的 token
   * **Description** *（可选）*
3. 点击 **Add connector**。

![添加自定义 MCP 服务器对话框，包含 Name、Server URL 和 Authentication 字段](https://mintcdn.com/phylo/qgDLbyvgnfIr4cVG/images/connectors-add-custom.png?fit=max\&auto=format\&n=qgDLbyvgnfIr4cVG\&q=85\&s=59d505662558c319dfbf419221c93262)

该 connector 会出现在列表中并带有 **Custom** 徽章，成员即可连接。

### 移除自定义 connector

在自定义 connector 上点击删除图标并确认。内置 connector 无法删除——只能禁用。

> [!WARNING]
>
> 删除自定义 connector 会为整个组织移除它，并断开每位成员与其的连接。此操作无法撤销。

## 安全与隐私

* **按人连接。** 连接是按用户进行的；agent 始终仅以你自己的权限行事。
* **静态加密。** OAuth token 和 personal access token 均加密存储。
* **仅在你的任务中使用。** agent 在你启动的任务中工作时代你调用 connector 工具。
* **你始终保持控制。** 可以随时禁用单个工具或断开连接。管理员控制组织中有哪些 connector。

切勿将外部服务的凭证粘贴到任务消息或个人指令中。只能在 connector 的凭证流程中输入。
