# 管理成员与用量

> 管理组织成员权限与角色、追踪全组织额度消耗，并为不同团队设置精细使用上限

作为工作区管理员或所有者，你可以决定谁能访问 BioAgent、持有何种角色以及每人可消耗的额度上限。本页适用于批量引导团队成员上线、及时收回离职人员权限以及审计组织整体使用情况。

> [!NOTE]
>
> 仅面向 **Team** 与 **Enterprise** 工作区的管理员和所有者开放。其中 **Organization Settings**、组织额度池（Credit Pool）、用量策略（Usage Policies）与 **Organization Insights** 仅限 Enterprise 企业部署。

## 添加与管理成员

管理入口因工作区类型而异：

| 工作区类型 | 管理入口 |
| - | - |
| **Team（团队版）** | 切换至团队工作区后，打开 **Settings → Members**。 |
| **Enterprise（企业版）** | 点击头像菜单 → **Organization Settings → Users**。 |

### 在团队工作区中管理

* **邀请新成员**：详见[配置团队工作区](/docs/admin/set-up-your-team#邀请同事加入团队)。
* **调整角色**：在 **Team Members** 列表中将成员角色在 **Member** 与 **Admin** 间切换（不能更改自己的角色或 Owner 的角色）。
* **移除成员**：点击成员旁的删除图标并在 **Remove team member?** 确认。该成员会立即失去团队工作区全部数据权限，其个人工作区不受影响。

### 在企业组织设置中管理（Enterprise）

> [!NOTE]
>
> 仅限 Enterprise 企业部署。

默认情况下，员工首次通过公司单点登录（SSO）进入即自动加入组织，无需手动发邀请。如果贵组织启用了「受邀加入」模式，页面会显示 **Invite users** 与停用（Deactivate）按钮。

查找成员：

1. 打开 **Organization Settings → Users**。
2. 在 **Search users** 输入姓名或邮箱搜索。
3. 可按 **Admins**、**Department（部门）** 或 **Upload access（上传权限）** 组合筛选。

修改角色、部门或上传权限：

1. 点击目标成员旁的编辑图标。
2. 在 **Edit member** 中调整 **Role**（Member / Admin）与 **Department**；若组织启用了上传管控，还可勾选 **Allow this user to upload data**（参见[控制谁可以上传数据](/docs/admin/data-and-tool-policies#控制谁可以上传数据)）。
3. 保存更改。

批量邀请（仅受邀模式）：

1. 点击 **Invite users**。
2. 在 **Enter emails** 粘贴邮箱列表，或点击 **Upload spreadsheet** 上传包含 `Email` 列（及可选 `Department` 列）的 CSV / Excel 文件，单次最多支持 250 人。
3. 可选设定默认 **Department** 与 **Role**，点击 **Send invitation**。

停用离职人员（仅受邀模式）：点击成员旁的停用图标并在 **Deactivate user** 确认。

> [!WARNING]
>
> 停用后该账号无法再登录，其名下已有组织数据会被归档。如需恢复访问，需重新发送邀请。

## 追踪组织额度消耗

在 Team 工作区中，**Settings → Usage** 展示你个人的每日消耗，每位成员享有独立的日额度而非共享池；按人细分的组织用量报表仅限 Enterprise。

在 Enterprise 中打开 **Organization Settings → Usage**：

| 面板 | 展示内容 |
| - | - |
| **Credit Pool（额度池）** | 合同周期内已用额度对比承诺总额，同时显示 **Remaining（剩余）** 与 **Overage（超额）**。 |
| **Daily Consumption（每日消耗）** | 按日统计的消耗趋势图，可按 **Date range** 切换时段或用 **Filter users** 聚焦特定人员。 |
| **Usage by User（按人明细）** | 每位成员的累计消耗，支持点击 **Download** 导出 **CSV (.csv)** 或 **Excel (.xlsx)**。 |

## 配置用量限制

### 暂停高消耗单条消息

**Single message limit（单条消息上限）** 用于在单次提问开销过高时自动暂停，普通成员可见但无法修改：

| 工作区 | 配置路径 | 计量单位 |
| - | - | - |
| **Team** | **Settings → Usage** | 占成员每日额度的百分比 |
| **Enterprise** | **Organization Settings → Usage → Usage Limits** | 具体额度数值（Credits） |

填写数值后点击 **Save** 保存（若未显示该卡片，表示当前工作区未启用）。

### 使用用量策略限制成员额度（Enterprise）

> [!NOTE]
>
> 仅限 Enterprise 企业部署。

**Usage policy（用量策略）** 可按日、周或自然月为成员设置额度封顶；每人关联一条策略，未单独指定的成员自动适用默认策略（Default policy）：

1. 打开 **Organization Settings → Usage** 并滚动到 **Usage Limits**。
2. 在 **Usage policies** 下点击 **Create policy**。
3. 输入 **Policy name**（如对应课题组或部门名）。
4. 对需要封顶的周期取消勾选 **Unlimited**，填入 **Daily limit**、**Weekly limit** 或 **Monthly limit**。
5. 点击 **Create policy** 保存。

为成员分配策略：在 **Member caps** 中勾选成员，点击 **Set policy…** 选择目标策略即可。成员触及任一周期上限时将暂停消耗直至该周期重置；删除某策略时，其下成员自动回落至默认策略。

## 查看组织采纳度（Organization Insights）

> [!NOTE]
>
> 仅限 Enterprise 企业部署，且需由 BioAgent 团队按管理员逐一开通访问权限。

1. 打开头像菜单并选择 **Organization Insights**。
2. 查看近 30 天的 **Total Users**、**Users with sessions** 与 **Avg Sessions/User** 核心指标。
3. 在 **Users** 列表中按姓名或邮箱检索成员活跃情况。
4. 点击 **Download CSV** 导出数据用于内部汇报。

## 常见问题

> [accordion] 为什么在 Enterprise 用户页看不到 Invite users 按钮？
>
> 贵组织采用企业单点登录（SSO）自动开通模式，成员首次通过公司 SSO 登录即自动出现在 **Users** 列表中，无需手动发邀请。

> [accordion] 团队版成员是共用同一个额度池吗？
>
> 不是。Team 工作区中每位成员各自享有独立的每日额度；Enterprise 企业版才使用合同共享额度池，并通过用量策略对个人封顶。

> [accordion] 成员触及用量上限时会看到什么？
>
> 触发单条消息上限时当前任务会暂停；触及用量策略周期上限后，成员在对应周期重置前无法继续消耗新额度。

> [accordion] 管理员能查看成员向 BioAgent 提了什么问题吗？
>
> 仅限 Enterprise 部署，且仅当 BioAgent 为指定管理员明确开通包含对话查阅权限的 **Organization Insights** 时才可查看；管理员无法自行给自己授权。

## 相关指南

> [card] [配置团队工作区](/docs/admin/set-up-your-team)
>
> 创建 Team 工作区、管理席位并邀请同事。

> [card] [设置数据与工具策略](/docs/admin/data-and-tool-policies)
>
> 管控上传权限、沙箱出网白名单与 MCP 连接器。

> [card] [计费常见问题](/docs/pricing-faq)
>
> 了解订阅方案、席位计费与额度规则。

> [card] [管理账户与用量](/docs/account/manage-account)
>
> 查看个人每日用量与偏好设置。
