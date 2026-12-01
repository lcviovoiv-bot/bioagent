# 排查与解决问题

> 根据界面提示定位问题原因、按步骤自助排查，并了解何时联系技术支持

直接从屏幕上看到的现象入手。下面按常见症状列出成因、建议排查顺序，以及对应专题指南链接。

> [!NOTE]
>
> BioAgent 的可用能力会因订阅方案和工作区策略而不同，企业管理员也可能关闭部分功能。如果文档中提到的某个入口在界面上缺失，上报故障前请先向工作区管理员核实。

| 你看到的现象 | 对应排查章节 |
| - | - |
| **Too many files**，或上传按钮置灰 | [文件无法上传或附加](#文件无法上传或附加) |
| **Message queued**，或出现额度上限横幅 | [消息排队或被额度上限拦截](#消息排队或被额度上限拦截) |
| **Paused at your single message limit.** | [任务运行到一半自动暂停](#任务运行到一半自动暂停) |
| 任务没动静，或显示 **Awaiting input** | [任务看似卡住不动](#任务看似卡住不动) |
| 出现 **Auto-answered / Auto-approved**，BioAgent 没问就直接跑了 | [BioAgent 未经确认直接执行了计划](#bioagent-未经确认直接执行了计划) |
| **Failed**、**Interrupted**，或流水线停止 | [任务失败或意外中止](#任务失败或意外中止) |
| **Preview not available for this file type** | [结果文件无法在线预览](#结果文件无法在线预览) |
| 找不到 BioAgent 声称生成的文件 | [找不到结果文件](#找不到结果文件) |
| **Review** 按钮缺失、置灰或失败 | [科学复核不可用或失败](#科学复核不可用或失败) |
| **Access Restricted** 或 **Unable to Load Replay** | [共享回放链接打不开](#共享回放链接打不开) |
| 模型选择菜单消失或置灰 | [模型菜单缺失或无法切换](#模型菜单缺失或无法切换) |
| 找不到 **Import from cloud storage** 或 **Connectors** | [云存储导入或连接器未显示](#云存储导入或连接器未显示) |

## 文件无法上传或附加

**常见原因：** 单条消息最多允许附加 100 个文件，或组织管理员关闭了该账号的上传权限。

1. 看到 **Too many files**（单次最多附加 100 个文件）时，请将文件先压缩成单个 `.zip` 包再上传附加。
2. 云存储导入受同样限制：选超 100 个文件或通过链接导入含 100+ 文件的目录会提示 **Folder has more than 100 files.**，请先打包后再导入。
3. 如果 **Upload files / Upload folder** 置灰并提示 **Your organization's admin has disabled file uploads.**，说明管理员关闭了你的上传权限，请联系管理员开通。
4. 若同一合规文件反复上传失败，请记录文件名、体积、格式及完整报错信息，并[报告问题](/docs/support/bug-reporting)。

所有导入方式见[导入你的数据](/docs/data/bring-in-your-data)。

## 消息排队或被额度上限拦截

**常见原因：** 今日免费/套餐额度已用完，系统暂存新请求等待重置或改用预付余额。

1. 提示 **Message queued** 与预计等待分钟数时，可保持等待，系统会在轮到时自动执行。
2. 点击 **Notify me** 可在开跑时收到浏览器通知，或点击 **Cancel** 放弃排队。
3. 拥有预付余额时点击 **Start now** 可免排队立即执行；没有余额可点击 **Add funds** 充值（团队空间下请联系管理员充值）。
4. 顶部横幅提示 **You've used up your daily usage.** 时，等待标注的重置时间后再试；Free 方案可直接点击 **Upgrade to Pro** 升级。

详见[管理账户与用量](/docs/account/manage-account)与[计费常见问题](/docs/pricing-faq)。

## 任务运行到一半自动暂停

**常见原因：** 单条消息触及消耗保护上限，或执行期间预付余额耗尽。

1. 看到 **Paused at your single message limit.** 时，点击 **Continue** 即可让 BioAgent 接着跑。
2. 如需提高保护上限，点击卡片上的 **Raise limit**（Pro）或 **Upgrade**（Free），或在 **Usage & Billing** 的 **Single message limit** 卡片中修改；团队/企业账号若提示 **Contact an admin** 请联系管理员。
3. 看到 **Paused because your balance ran out.** 时，点击 **Add funds** 充值（团队余额耗尽请联系管理员）。
4. 看到 **Paused because your balance couldn't be checked.** 时，任意发送一条消息重试即可。

详见[运行任务](/docs/tasks/run-a-task)。

## 任务看似卡住不动

**常见原因：** 绝大多数情况下，BioAgent 正在等待你确认澄清/计划，或在后台执行耗时计算，并非卡死。

1. 检查项目侧栏顶部：归类在 **Awaiting input（等待输入）** 下的任务都在等你回复。
2. 打开任务滚到底部，回答 **Before I proceed...** 澄清问题，或对执行计划点击 **Yes, proceed with the plan**。
3. 若显示 **Waiting on agents**，说明子智能体或后台作业正在运行，完成后会自动衔接。
4. 如果长时间既未等待输入也无进度更新，记录任务链接与执行轨迹最后一步，[报告问题](/docs/support/bug-reporting)。

## BioAgent 未经确认直接执行了计划

**常见原因：** 该任务开启了 **Auto 模式**，系统自动回答了澄清问题并批准了计划。

1. 查看消息框 **+** 旁的 **Run options** 按钮：显示 **Auto** 即表示处于自动模式。
2. 点击 **Clarification answered（Auto-answered）** 或计划卡片（**Auto-approved**）核查 BioAgent 的默认假设。
3. 若某项选择不符预期，直接在输入框发消息纠偏（点击 **Send now** 可立即打断生效）。
4. 下次想先人工把关，打开 **Run options** 关闭 **Auto**。

详见[使用 Auto 模式](/docs/tasks/run-a-task#使用-auto-模式让-bioagent-自动推进)。

## 任务失败或意外中止

**常见原因：** 某一步骤代码报错、任务被手动暂停，或 Nextflow 流水线触发预算/套餐/并发上限。

1. 轨迹显示 **Interrupted** 表示曾被暂停，直接发送新消息或点 **Resume** 即可继续。
2. 任务标注 **Failed** 时，悬停上一条用户消息点击 **Retry（重试）**，或直接追问 BioAgent 失败原因及修复方案。
3. 流水线提示 **Stopped: this submission's budget was reached.**：提高该流水线预算后再恢复运行。
4. 流水线提示 **Stopped: the account's plan or usage limit blocked more work.**：先检查 **Usage & Billing** 额度状态再恢复。
5. 流水线提示 **Waiting for pipeline capacity**：并发槽位已满，等待空出或取消另一条占用中的流水线。
6. 若确认属于平台异常而非输入数据问题，记录任务链接与失败步骤并[报告问题](/docs/support/bug-reporting)。

## 结果文件无法在线预览

**常见原因：** 内置查看器暂不支持该格式，或文件体积超过在线预览阈值。

1. 提示 **Preview not available for this file type** 时，请直接点击下载在本地软件打开。
2. 基因组浏览器暂不直接预览 `.vcf.gz`、`.bed.gz`、`.sam` 与 `.bcf`；可让 BioAgent 另存为未压缩 `.vcf` 或已建索引的 `.bam`。
3. 提示 **File Too Large to Preview**（例如基因组文件 > 500 MB）时，请下载本地查看。
4. BAM 文件打开后看不到 Reads：确认同任务结果下存在完整命名的索引文件（如 `sample.bam.bai`）并放大到较小区段。

详见[查看基因组与影像文件](/docs/viewers/genomics-and-imaging)。

## 找不到结果文件

**常见原因：** **Results** 面板被隐藏，或结果列表尚未与存储同步刷新。

1. 点击任务顶部栏 **Layout** 并勾选开启 **Results**。
2. 点击 Results 标题栏的刷新图标（**Refresh results from storage**）。
3. 在当前任务直接问 BioAgent：「请列出你创建的所有文件及各自保存路径」。
4. 若 BioAgent 报出的文件确实不存在，请[报告问题](/docs/support/bug-reporting)。

## 科学复核不可用或失败

**常见原因：** **Review** 按钮仅出现在已完成任务的最新一条回复下，且同一时间仅支持运行一次复核。

1. 等待 BioAgent 完成当前回答后再点 **Review**。
2. 仅最新一条尚未追问的回复支持发起复核；早期历史回复不显示按钮。
3. 若已有复核在进行中，请待其完成或点 **Stop** 取消。
4. 提示 **Scientific review failed — please try again.** 时点击 **Try again** 重试。

## 共享回放链接打不开

**常见原因：** 链接设为「仅限受邀用户」而当前登录邮箱不在名单中，或分享者已撤销链接。

1. 提示 **Access Restricted** 时，点击 **Sign In** 使用受邀邮箱登录。
2. 提示 **You do not have access to this shared replay.** 时，切换至受邀邮箱登录，或请分享者补充邀请你当前账号。
3. 提示 **Unable to Load Replay** 时，说明链接不存在或已被撤销，请联系分享者重新生成。
4. 回放能打开但结果文件打不开：分享者关闭了 **Include BioAgent-generated files**，请对方开启。

## 模型菜单缺失或无法切换

**常见原因：** 回复生成期间不允许切换模型，或受当前套餐与工作区策略限制。

1. 置灰提示 **Available once the current response finishes.** 时，待本轮回答结束即可切换；提示 **Available once the pending message is sent.** 时待排队消息发出。
2. 由其他任务派生的子任务运行在固定模型上，不显示模型菜单，请在父任务中调整。
3. **Custom** 子菜单中标注 **Unlock** 的模型暂未包含在当前订阅套餐中。
4. 若完全看不到模型菜单，请联系工作区管理员确认可用模型范围。

## 云存储导入或连接器未显示

**常见原因：** 云存储导入与 MCP 连接器默认关闭，需由工作区单独启用。

1. 在消息框点击 **+** 未看到 **Import from cloud storage**，说明工作区未开通云导入或账号被禁用了上传。
2. 打开 **Settings → Connectors** 未看到 **MCP Connectors** 卡片，说明工作区未启用连接器。
3. 请联系工作区管理员开通对应功能或放行所需连接器；在此之前可先下载到本地，再通过 **Upload files** 上传。

## 问题仍未解决？

1. 在左侧栏点击 **Help → Report a bug**，说明预期行为、实际现象与复现步骤并提交。详见[报告问题](/docs/support/bug-reporting)。
2. 账户、账单或权限类咨询请通过左侧栏 **Help** 入口联系客服，详见[联系支持](/docs/support/customer-support)。

提交工单时请附上任务链接、完整报错提示与大致发生时间，**切勿包含密码、令牌或机密数据**。

## 相关指南

> [card] [运行任务](/docs/tasks/run-a-task)
>
> 发起任务、回答澄清并在运行中随时纠偏。

> [card] [导入你的数据](/docs/data/bring-in-your-data)
>
> 上传文件、文件夹或复用项目云盘中的已有数据。

> [card] [管理账户与用量](/docs/account/manage-account)
>
> 查看实时额度、上限配置与当前订阅方案。

> [card] [报告问题](/docs/support/bug-reporting)
>
> 向 BioAgent 团队提供排查产品故障所需的关键信息。
