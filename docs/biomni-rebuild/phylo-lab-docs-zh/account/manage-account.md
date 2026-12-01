# 管理账户与用量

> 配置个人偏好、按任务选择模型、实时跟踪额度消耗、升级至 Pro 并管理个人资料与隐私

**Settings（设置）** 是集中配置 BioAgent 工作偏好、查看订阅套餐与用量以及管理个人档案与数据隐私的入口。

> [!NOTE]
>
> 本页说明基于个人工作区（Personal workspace）。团队与企业工作区的菜单项可能略有不同，且**个性化**与**隐私**等设置在每个所属工作区中独立保存。

## 配置个人研究偏好

### 打开设置

1. 点击左侧导航栏底部的头像或姓名缩写。
2. 选择 **Settings（设置）**，默认进入 **Usage & Billing（用量与账单）**。
3. 在 **Workspace（工作区）** 下点击 **Personalization（个性化）**。

设置菜单分为三大分组：**Account（账户资料）**、**Workspace（个性化、项目与账单）** 以及 **Data（隐私与外部数据源）**。项目级说明配置请见[项目与云盘](/docs/features/projects-and-drive)。

### 选择常用编程语言与图表格式

* **Preferred Coding Language（首选编程语言）**：可选 **Python**、**R** 或 **Any（自动）**；选择 **Any** 时，BioAgent 按任务特性自行挑选最合适语言。
* **Image Output Format（图像输出格式）**：可选 **PNG**、**SVG** 或 **Any**；投稿与汇报推荐 **SVG** 矢量格式以便无损缩放和在线二次编辑。

下拉选项修改后立即自动保存。同一卡片还提供界面 **Theme（主题边框风格）** 与 **App Language（界面语言）** 设置。

### 添加常驻自定义指令（Custom Instructions）

**Custom Instructions** 是 BioAgent 在你每个任务中都会自动遵循的固定偏好，例如「默认报告 BH 校正后的 FDR 值」或「一律使用国际标准单位（SI）」。

1. 在 **Add new entry...** 输入框中写入一条指令。
2. 点击 **+** 添加到列表，可重复添加多条。
3. 点击 **Save Changes（保存更改）**，看到 **Saved successfully!** 即生效。

> [!WARNING]
>
> 自定义指令不会自动保存。离开页面前若未点击 **Save Changes**，当前修改将会丢失。

如需修改，直接编辑列表文案后重新保存；如需删除，悬停条目点击 **×** 后保存。请勿在自定义指令中填写密码或 API 密钥。

### 复用历史产物与开启自动科学复核

卡片底部提供两个即时生效的开关：

* **Use previous session results（复用前序任务结果）**：允许 BioAgent 读取并引用同一项目下历史任务生成的结果文件；希望每次从零独立开始时可关闭。
* **Auto scientific review（自动科学复核，实验性）**：针对实质性科研分析，自动触发科学复核并根据可执行建议自行修正。详见[科学复核](/docs/features/scientific-review)。

## 为任务选择模型档位

每个任务运行在指定模型档位上，模型选择器位于消息输入框发送按钮旁（若屏幕过窄被隐藏，适当拉宽窗口即可显示）：

| 档位 | 适用场景 |
| - | - |
| **Standard** | 日常科研问答与常规分析，额度消耗最低。 |
| **Max** | 综合能力最强的模型，适合高难度推理与多模态输入，额度消耗最高。 |
| **Adaptive** | 按任务复杂度自动匹配合适模型，消耗视实际选用模型而定。 |

切换方式：

1. 点击消息框中的当前档位名（如 **Standard**）。
2. 选择 **Standard**、**Max** 或 **Adaptive**。

新档位从下一条消息起生效，也可以在新建任务前直接选好。仅当智能体空闲时允许切换；生成回复期间选择器置灰并提示 **Available once the current response finishes.**。

> [!TIP]
>
> 建议先用 **Standard** 探索，遇到关键难点切到 **Max**，常规跟进再切回 **Standard**，可显著延长每日额度使用时间。

部分工作区还提供更多档位或 **Custom** 自定义子菜单，详见[模型与算力](/docs/features/models-and-compute)。

## 查看用量与配额

用量取决于任务消耗的模型推理与后台算力，而非发送消息条数——一次多步组学分析的消耗远高于简单文字问答。详细计费口径见[计费常见问题](/docs/pricing-faq)。

### 从消息框快捷查看

1. 点击消息框中的模型档位名称。
2. 悬停或指向 **Usage（用量）**。

**Today** 一行显示今日**剩余**百分比及重置倒计时（例如 `62% left · resets in 7h 18m`），进度条随消耗逐步填满。

### 在设置页查看详情

打开 **Settings → Usage & Billing**，可查看当前 **Plan（套餐）** 与 **Daily usage（今日已用百分比）** 及重置倒计时；如果账户同时受周/月度限额约束，也会逐行展示对应重置日期。

### 触发日额度上限时的表现

超出每日额度后，BioAgent 会先将新消息放入队列而非直接拒收，消息框提示 **Message queued** 与预计等待时长：可点击 **Notify me** 开启浏览器开跑提醒，或点击 **Cancel** 取消排队。

继续超额后系统可能暂停接收新消息直至额度重置；Free 方案上方会提示 **You've used up your daily usage.** 并提供 **Upgrade to Pro** 快捷入口。

### 单条消息触发消耗保护上限

当单条消息开销过高时，BioAgent 会自动暂停并提示 **Paused at your single message limit.**：点击 **Continue** 可允许继续，Free 方案同时提供 **Upgrade**，Pro 方案提供 **Raise limit**。

Pro 用户可自行调整该保护比例：

1. 在 **Usage & Billing** 中找到 **Single message limit** 卡片。
2. 输入单条消息允许占用的日额度百分比。
3. 点击 **Save** 保存。

## 升级至 Pro 方案

Pro 提供更高的每日额度、更高并发任务数与 HPC 超算作业优先队列。价格、学术优惠与配额对比见[计费常见问题](/docs/pricing-faq)。

### 订阅步骤

1. 打开 **Settings → Usage & Billing**。
2. 点击 **Upgrade to Pro**（若邮箱符合学术优惠资格，按钮会直接显示折后价）。
3. 核对方案摘要并点击 **Add payment method**。
4. 在安全支付页面填写付款信息。
5. 返回 BioAgent，确认已绑定的支付方式并点击 **Subscribe for ...** 完成开通。

系统显示 **Activating Your Pro Plan…**（通常 10–20 秒），出现 **Your Pro subscription is now active!** 后页面即切换为 Pro 账单面板。

> [!NOTE]
>
> 仅添加支付方式不会扣费，只有点击 **Subscribe for** 确认订阅后才会发起扣款。

如有优惠码，在 **Usage & Billing** 卡片点击 **Have a coupon code?** 输入并点击 **Apply** 即可。

### 管理或取消订阅

均在 **Usage & Billing** 卡片内完成：

* **更换支付卡**：在 **Payment method** 行点击 **View → Update**。
* **修改发票与抬头信息**：在 **Billing details** 下点击 **Update billing details**。
* **取消订阅**：点击 **Cancel subscription → Yes, cancel**。在当前已付周期结束前仍保留 Pro 权益，到期后自动降为 Free；到期前反悔可随时点击 **Resubscribe** 恢复。

## 管理个人资料与隐私

### 编辑个人档案

1. 打开 **Settings → Account → Profile**。
2. 更新姓名、**Profile Photo（头像）**、**Organization（机构）**、**Title（头衔）**、**Research Links（Google Scholar/个人主页）**、**ORCID iD** 与 **Research Areas（研究领域）**。
3. 点击 **Save**，出现 **Profile updated.** 即生效。

### 更换账号邮箱

1. 在 **Profile** 页面 **Account email** 旁点击 **Change email**。
2. 填写 **New email address** 并点击 **Send verification code**。
3. 输入新邮箱收到的 6 位验证码并点击 **Verify and switch email**。

更换后系统会自动登出其他浏览器会话并通知原邮箱。如果原邮箱享有学术优惠而新邮箱不符合条件，切换前系统会明确提示优惠将被取消。发票接收邮箱与登录邮箱相互独立，请在 **Billing details** 中单独修改。

### 控制任务是否用于模型改进

1. 打开 **Settings → Data → Privacy**。
2. 按需开启或关闭 **Help improve BioAgent** 开关。

该开关决定你的任务会话是否可用于训练和改进 BioAgent AI 模型（默认开启）。修改仅对当前工作区之后新建的任务生效，已有任务保持原设置。

### 任务结束邮件通知与退出登录

* 邮件提醒按单个任务配置：在任务输入框点击 **+ → Alerts** 开启 **Email me when this task ends** 并选择持续天数（1 天 / 1 周 / 1 个月）。
* 退出登录：点击左侧栏底部头像并选择 **Log out**。

## 常见问题

> [accordion] 自定义指令会对每一个任务都生效吗？
>
> 是的，会对你在该工作区下发起的全部任务生效。如果某条规则只适用于单个课题，请配置在项目级指令中，参见[个性化与记忆](/docs/features/memory)。

> [accordion] 为什么设置页显示的用量百分比和消息框模型菜单里不一样？
>
> 两者方向相反：设置页的 **Daily usage** 显示今日**已用**比例，消息框模型菜单里的 **Today** 显示今日**剩余**比例。

> [accordion] 每日额度什么时候重置？
>
> 每天重置一次。模型菜单的 **Today** 行与设置页的 **Daily usage** 行都会实时显示距离下次重置的剩余时间。

> [accordion] 如何注销或删除我的账户？
>
> 设置页暂不提供自助删号入口，请[联系支持团队](/docs/support/customer-support)协助处理。

## 相关指南

> [card] [模型与算力](/docs/features/models-and-compute)
>
> 了解模型档位差异与后台算力调度机制。

> [card] [个性化与记忆](/docs/features/memory)
>
> 配置个人常驻偏好与项目专属背景指令。

> [card] [计费常见问题](/docs/pricing-faq)
>
> 订阅方案、价格、学术折扣与账单规则全解。

> [card] [联系支持](/docs/support/customer-support)
>
> 获取账户、账单或权限问题的官方协助。
