# 设置数据与工具策略

> 控制分析沙箱允许访问的外部网站、成员可用的连接器、数据上传权限以及专有分子数据保护规则

策略（Policies）让管理员与所有者能够为全组织一次性设定安全护栏：规范分析环境可以访问哪些互联网域名、智能体可以调用哪些外部工具，以及哪些人员可以上传或传出数据。

> [!NOTE]
>
> 本页多数治理能力面向 **Enterprise** 企业部署，部分开关由 BioAgent 在交付环境时启用，各小节会注明适用范围。连接器管控在已启用连接器的 **Team** 团队工作区中同样对管理员开放，详见[部署选项](/docs/deployment-options)。

## 限制沙箱出网访问（Egress）

精细控制分析沙箱可以连接的外部网站（仅适用于已启用沙箱出网过滤的专属托管或企业部署）：

1. 打开 **Organization Settings → Egress**（Enterprise）或 **Settings → Egress**。
2. 在 **Standard（标准）** 标签页开启 **Standard session egress**，开启后沙箱仅允许访问白名单内域名。
3. 输入域名并点击 **Add**；以英文点号开头的条目（例如 `.uniprot.org`）会同时放行所有子域名。
4. 如需批量导入，点击 **Bulk import** 粘贴 URL 或域名列表，点击 **Preview** 预览确认后导入。
5. 点击 **Save egress settings**，出现 **Saved.** 即生效。

> [!WARNING]
>
> 关闭 **Standard session egress** 时，沙箱可访问任意公网地址；若开启开关但白名单留空，则沙箱将被禁止访问所有外部站点。

### 针对受限数据会话收紧出网规则

**Restricted（受限）** 标签页可为包含受限数据的会话设定更严格的白名单：

1. 切换至 **Restricted** 标签页。
2. 开启 **Restricted-session egress**。
3. 添加允许访问的域名并点击 **Save egress settings**。

受限会话必须同时通过 Standard 与 Restricted 两张白名单校验，因此未出现在标准白名单中的域名不会生效；关闭该开关时受限会话回落使用标准白名单。

## 管理企业内部工具与连接器

连接器通过 Model Context Protocol（MCP）让智能体对接外部或企业自建服务（如内部实验测定数据库）：

| 工作区 | 管理员配置入口 |
| - | - |
| **Team** | **Settings → Connectors** |
| **Enterprise** | **Organization Settings → MCP Servers** |

打开对应连接器开关即可向全员开放，或点击 **Add custom connector** 接入企业自建 MCP 服务；开启后由成员各自认证自己的账号。未开启的连接器对普通成员显示为置灰并提示联系管理员。完整配置步骤见[连接器](/docs/features/connectors)。

## 保护专有化学与生物结构

当 BioAgent 为贵组织启用敏感分子拦截检测时（由 BioAgent 部署侧开启，无独立管理开关，如需开通请联系专属顾问），智能体在执行代码或向外部发起请求（网页检索、文献检索或连接器调用）前，会自动扫描内容是否包含 SMILES、InChI、蛋白/DNA 序列或特定化合物名称。

一旦命中，科研人员会看到 **Proprietary data check** 或 **Confidential data check** 确认弹窗并做出选择：

| 选择 | 后续行为 |
| - | - |
| **Yes, proprietary / Yes, confidential（是，属于专有/机密）** | 这些分子值在本会话剩余期间全程拦截，禁止出网与执行。 |
| **No, not proprietary / No, not confidential（否，非机密）** | 放行当前步骤，且本会话不再对相同值重复询问。 |

## 控制谁可以上传数据

> [!NOTE]
>
> 仅限已开启上传限制的 Enterprise 企业部署。

未获上传授权的成员会看到上传按钮置灰，并提示管理员已禁用文件上传。授权步骤：

1. 打开 **Organization Settings → Users**。
2. 使用 **Upload access** 筛选器查看当前授权情况。
3. 点击目标成员旁的编辑图标。
4. 开启 **Allow this user to upload data** 并保存。

请提醒该成员刷新页面以使新权限立即生效。

## 展示企业数据合规提醒

> [!NOTE]
>
> 仅限 Enterprise 企业部署，由 BioAgent 按贵司规范配置。

企业部署会在文件上传控件旁提醒用户勿上传受禁数据（如受保护健康信息 PHI、支付卡号、政府身份证件、生物特征或出口管制信息）。BioAgent 可按需定制：

* 提醒展示时机：始终显示、仅添加文件后显示（默认）或隐藏。
* 替换为贵司自定义合规声明文本或提高视觉醒目度。
* 要求用户在进入应用前点击 **I understand** 确认企业数据使用政策。

如需调整上述策略，请联系您的 BioAgent 企业代表。

## 常见问题

> [accordion] 科研人员反馈下载某个公开数据库失败，应该查哪里？
>
> 若启用了沙箱出网过滤，很可能是目标域名未在允许列表中。请前往 **Egress** 添加对应域名（加前导点 `.` 可覆盖子域名）并保存。

> [accordion] 普通成员可以自己开启新的 MCP 连接器吗？
>
> 不能。只有管理员和所有者能启用连接器；普通成员只能在管理员已启用的连接器上绑定自己的账号。

> [accordion] 如果用户在专有数据检查中选了「是（属于专有）」，之后会发生什么？
>
> 被标记的分子结构或序列将在当前会话剩余全程受到拦截：包含这些值的代码不会运行，外部检索与连接器调用也不会包含这些数据。

> [accordion] 为什么我在设置里看不到 Egress 菜单？
>
> 说明当前工作区未启用沙箱出网过滤。如需网络出网白名单管控，请咨询 BioAgent 专属托管或企业部署方案。

## 相关指南

> [card] [连接器](/docs/features/connectors)
>
> 了解成员如何认证并使用已开放的外部 MCP 工具。

> [card] [部署选项](/docs/deployment-options)
>
> 对比 BioAgent Cloud、BioAgent Hosted 与 Enterprise Hosted。

> [card] [管理成员与用量](/docs/admin/people-and-usage)
>
> 变更成员角色、停用离职账号并设定额度策略。

> [card] [配置团队工作区](/docs/admin/set-up-your-team)
>
> 创建团队工作区并邀请同事加入协作。
