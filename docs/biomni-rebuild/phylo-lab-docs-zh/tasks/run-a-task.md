# 运行任务

> 发起任务、回答 BioAgent 的澄清问题、确认执行计划、运行中纠偏并获取完整结果

在 BioAgent 中，一个**任务（Task）**就是围绕某项研究工作展开的一次完整对话。本页带你完整走通从发出第一条消息到拿到可核验结论的全过程：了解 BioAgent 何时会向你确认、如何在运行中途纠偏，以及任务结束后如何继续推进。

## 带上数据提出研究问题

1. 在项目侧栏点击 **+ Task（新建任务）**，进入带有问候语的新任务输入框。
2. 附加数据文件：将文件直接拖入消息框直至出现 **Drop files here** 后松手，或点击 **+** 选择 **Upload files（上传文件）**。已附加文件会以标签形式显示在输入框上方。
3. 用自然语言输入你想解决的问题（**What biomedical task can I help you with today?**），无需固定格式。
4. 按 Enter 或点击 **Send（发送）**；需要换行请按 Shift+Enter。

提交后，任务立即保存你的消息与附件，BioAgent 随即开始分析。

更多数据导入方式见[导入你的数据](/docs/data/bring-in-your-data)；想一次写清需求减少来回沟通，请参阅[如何描述任务](/docs/how-to-prompt)。

## 回答澄清问题

如果某个未明确的条件会实质性改变分析结果，BioAgent 会先征询确认而不是自行猜测。此时你会看到以 **Before I proceed, I'd like to clarify a few things:** 开头的编号问题列表：

1. 为每个问题选择合适选项（部分问题支持多选）。
2. 如果预设选项都不贴合，选择 **Other（其他）** 并直接输入补充说明。
3. 点击 **Submit（提交）**，BioAgent 将基于你的回答继续推进。

提交后，问题列表会折叠为 **Clarification answered** 一行，随时可点击展开回看。如果开启了[自动模式（Auto mode）](#使用-auto-模式让-bioagent-自动推进)，BioAgent 会自行回答并同时标注 **Auto-answered**。

### 确认是否启用技能（Skill）

当 BioAgent 匹配到可改变执行流程的专业技能时，会暂停并询问 **Use skill?**，同时展示技能名称与简介：

* 点击 **Use** 让 BioAgent 遵循该技能标准流程执行。
* 点击 **Don't use** 跳过该技能，按常规方式继续。

点击技能名称可先阅读详细说明。关于技能体系，见[技能](/docs/features/skills-and-capabilities)。

> [!TIP]
>
> 当 BioAgent 等待你回复澄清问题或审批计划时，该任务会置顶显示在项目侧栏的 **Awaiting input（等待输入）** 分组下，方便随时找回。

## 审阅并确认执行计划

面对步骤较多或存在开放路径的大型课题（如多步组学分析或长耗时超算作业），BioAgent 会在动手前先拟定计划；较简短的请求则会直接开始执行。

计划会以带标题的卡片形式呈现，写明实施步骤、预期产物及关键假设。卡片下方的输入框会提示 **Does this plan look good to you?**，你可以选择：

* **批准执行**：点击 **Yes, proceed with the plan**，任务随即启动，计划卡片状态变为 **Approved**。
* **修改计划**：在 **Tell BioAgent what you want to change in the plan...** 中输入调整要求并回车，BioAgent 会返回修订版计划供再次确认。
* **跳过计划**：点击 **No, continue without a plan**，直接跳过计划步骤继续推进。

点击计划卡片标题可折叠或展开详情。开启[自动模式](#使用-auto-模式让-bioagent-自动推进)时，系统会自动审批并显示 **Auto-approved**。

## 跟踪进度并随时纠偏

### 实时查看运行进度

执行期间，消息下方会实时展示当前状态（例如 **Thinking**、**Executing** 或 **Setting Up Your Machine**），已完成步骤会逐条累计在状态行上方。

右侧 **To-dos（待办清单）** 面板列出所有计划步骤并逐项勾选完成。如需审查任意步骤的实际代码，参阅[核查分析代码](/docs/tasks/review-results#核查分析代码)。

### 不必中断即可纠偏

你可以在 BioAgent 运行过程中直接补充指示，无需等整轮任务跑完：

1. 在消息框（**Message anytime to steer agent behavior...**）输入新要求并回车。
2. 你的消息会带着时钟图标排队显示在输入框上方；当前步骤一完成，BioAgent 就会读取并调整后续方向。

如果需要立刻生效，点击排队消息上的 **Send now（立即发送）**，BioAgent 会中止当前子步骤并马上响应。

### 使用 Auto 模式让 BioAgent 自动推进

> [!NOTE]
>
> 在 BioAgent Cloud 上，Auto 模式面向所有用户开放；在专属托管或企业私有部署中，具体可用性取决于工作区策略。

开启 Auto 模式后，BioAgent 不会停下来等你确认：它会自动回答澄清问题、记录所做假设、自动批准计划，并在匹配到技能时直接启用，非常适合需要无人值守运行的长耗时分析。

1. 点击消息框中 **+** 旁的 **Run options（运行选项）**（滑块图标）。
2. 开启 **Auto（自动回答澄清并批准计划）**，按钮随即显示为 **Auto**。
3. 如需关闭，再次打开 **Run options** 关闭 **Auto** 即可。

每个新任务默认关闭 Auto 模式，可在发送首条消息前或运行途中随时开关。变更对下一次澄清或计划生效；若当前已在等待输入，需先手动完成当前确认。

| 位置 | Auto 模式自动决策时的显示 |
| - | - |
| 澄清问题 | **Clarification answered** 并附带 **Auto-answered** 标记 |
| 计划卡片 | 显示 **Auto-approved** 而非 **Approved** |

点击对应条目或计划卡片即可回看 BioAgent 当时做的每一项假设与选择。

> [!TIP]
>
> 对于复杂度高或算力开销大的关键任务（如长时间 GPU 模拟或大规模流水线），建议关闭 Auto，由研究者亲自审阅计划与假设，通常能获得更稳妥的结果。

### 暂停与继续

1. 任务运行中且输入框为空时，**Send** 按钮会切换为 **Pause（暂停）**，点击即可暂停。
2. 状态栏变为 **Interrupted（已中断）**。
3. 点击 **Resume（继续）**，或直接发送新消息，BioAgent 即可从断点继续。

### 设置任务结束邮件提醒

长耗时任务无需守在页面旁，你可以配置邮件提醒：

1. 点击消息框中的 **+** 并指向 **Alerts（提醒）**。
2. 开启 **Email me when this task ends**，提醒会发送至你的账户邮箱。
3. 在 **Keep alerting for** 中选择有效时长（**1 day**、**1 week** 或 **1 month**）。

当任务完成、等待你的输入或执行失败时，系统都会发送邮件通知，到期后自动停止。开启期间 **+** 菜单会在 **Alerts** 旁显示 **On**。

### 单条消息触发用量上限暂停

系统对单条消息可消耗的用量设有保护上限。达到阈值时，任务会暂停并提示 **Paused at your single message limit.**：

* 点击 **Continue（继续）** 允许 BioAgent 继续执行。
* 卡片同时提供跳转链接，便于按你的套餐与角色调整限额。

用量计算方式见[模型与算力](/docs/features/models-and-compute)与[计费常见问题](/docs/pricing-faq)。

## 打开完整报告并继续追问

当任务产出完整分析报告时，回复末尾会附带 **Click to view full report** 卡片，点击即可在对话旁独立标签页中阅读与导出。详见[查看与核验结果](/docs/tasks/review-results)。

最新回复下方还会展示 **Follow-up questions（推荐追问）**，点击即可自动填入输入框，编辑后按回车继续深入；不想要的推荐项可点击行末 **×** 移除。

## 在已完成任务上继续迭代

已完成的任务会保持打开状态，直接发送下一条消息即可在既有分析上下文与产物之上继续拓展。

如果想在不改动原任务的前提下尝试另一条分析路线，可基于任意回复发起分支任务，详见[基于某条回复新建分支任务](/docs/tasks/review-results#基于某条回复新建分支任务)。

## 常见问题

> [accordion] 为什么 BioAgent 没有先给我展示执行计划？
>
> 只有在任务步骤多、存在开放选择且猜错代价较高时，BioAgent 才会先出计划卡片；常规请求会直接说明假设并动手执行，你仍可在运行中随时发消息纠偏。

> [accordion] BioAgent 没问我就直接跑完计划了，是怎么回事？
>
> 该任务开启了 Auto 模式，因此 BioAgent 自动回答了澄清并批准了计划（卡片标注 **Auto-approved**）。下次希望先审阅再执行，只需在 **Run options** 中关闭 **Auto**。

> [accordion] 任务运行时我可以关闭页面或离开吗？
>
> 可以，任务会在云端后台持续运行。建议通过 **+ → Alerts** 开启结束邮件提醒，方便在完成、需要确认或报错时第一时间得知。

> [accordion] 任务运行期间我发出去的消息会怎样处理？
>
> 消息会先在输入框上方排队等待，BioAgent 完成当前步骤后立即读取并调整；如需马上中断当前步骤处理，请点击排队消息上的 **Send now**。

> [accordion] 我不小心点了暂停，之前跑出来的工作会丢失吗？
>
> 不会。点击 **Resume** 或直接发送补充指示，BioAgent 就会接着断点继续运行。

## 相关指南

> [card] [查看与核验结果](/docs/tasks/review-results)
>
> 查找任务产物文件、核查来源与代码并跟进迭代。

> [card] [快速开始](/docs/quickstart)
>
> 创建第一个项目并走通首个分析任务。

> [card] [如何描述任务](/docs/how-to-prompt)
>
> 写出一次就能让 BioAgent 准确执行的任务说明。

> [card] [导入你的数据](/docs/data/bring-in-your-data)
>
> 上传数据文件并将其附加到分析任务中。
