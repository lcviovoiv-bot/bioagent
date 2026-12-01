# 更新日志

> 按时间倒序查看 BioAgent 最新产品更新与功能发布。

本页按时间倒序列出 BioAgent 的重要产品更新；在应用侧栏中打开 **帮助（Help）→ 最新动态（What's New）** 也可随时查看最新一期发布说明。

**2026 年 12 月 1 日**

68 项超算工具、Ketcher 结构预览与帮助中心全面重构

BioAgent 超算工具目录扩充至 68 项，新增 Ketcher 二维化学结构预览格式，并上线全新重构的 69 篇双语帮助中心。

* **68 项超算工具与 GROMACS GA**：新增深度学习分子对接工具 `gnina`（GPU，dev）与抗体/纳米抗体设计工具 `opengerminal`（GPU，dev）；`gromacs-cpu` 与 `gromacs-gpu` 正式晋升全量可用（GA）。详见[模型与算力](/docs/features/models-and-compute)。
* **Ketcher 化学结构预览**：新增 `.ket`、`.rxn`、`.cdxml`、`.cml` 与 `.xyz` 的上传与预览支持，配合表格内 SMILES 结构渲染。详见[分子与化学结构](/docs/features/chemical-structures)。
* **69 篇帮助中心全面重构**：更新全部指南、实战工作流、API 示例与 OpenAPI 参考文档，新增 `Ctrl+K` 全文搜索、浅/深色主题切换以及面向 AI 工具的 `/docs/llms.txt` 与 `/docs/llms-full.txt` 端点。

**2026 年 11 月 23 日**

化学分析能力与 Adaptive 自适应模式

BioAgent 现可辅助药物化学家规划下一轮合成方向，并推出全新 **Adaptive** 档位按任务自动匹配最合适模型。

* 化学结构现可直接显示在表格与卡片网格中，并支持在结构编辑器中绘制或修改分子后直接发给 BioAgent。详见[分子与化学结构](/docs/features/chemical-structures)。
* OpenFold3、OpenFreeEnergy、REINVENT4 与 Chemprop 现已接入 BioAgent 算力集群，由智能体按需代为运行。
* 新增多套药物化学技能，帮助智能体判断方法适用前提、解读输出并围绕构效数据推理。
* 选择 **Adaptive** 让 BioAgent 在任务启动时自动选模：简单问答、摘要和小改动采用更轻快、低消耗模型，复杂多步分析自动调度高推理模型。建议在首条消息写清主目标与关键背景，便于精准路由。详见[模型与算力](/docs/features/models-and-compute)。

**2026 年 10 月 28 日**

幻灯片与科研图表内置编辑器

无需下载文件或重开对话，直接在 BioAgent 中精细编辑汇报幻灯片与 SVG 图表。

* 幻灯片在对话旁的独立标签页中以可编辑 Deck 打开：点击 **Edit** 后双击文本改写，在右侧面板调整字号或颜色，完成后点击 **Save**。
* 点击 **Comment** 并选中幻灯片中的任意元素描述修改意见，需求会自动携带选中元素上下文发回对话。
* 支持演讲者备注、点击 **Present** 全屏放映，以及点击 **Export** 导出 **PowerPoint（.pptx）** 或 **PDF**。
* 打开结果中的 SVG 图表点击 **Edit**，可修改标注文字、填充色与描边，随后导出为 SVG 或 PNG。详见[查看与核验结果](/docs/tasks/review-results)。

**2026 年 10 月 19 日周**

Nextflow 流水线中心

运行经过验证的开源 Nextflow 流水线，或将探索性分析一键封装为可复跑的标准化流程。

* 在左侧栏打开 **Pipelines（流水线）**，选用 RNA-seq、单细胞或变异检测流程，或上传自有 Nextflow 流水线。
* 说明分析目标并附上数据，BioAgent 自动准备输入表、在云端/超算运行并实时展示各步骤进度。
* 在已有任务中可通过 **+ → Resources** 引入流水线。
* 让 BioAgent 将当前分析「转为 Nextflow 流水线（Beta）」，即可获得可审阅、可复现、可共享的流水线代码包。详见[流水线](/docs/features/pipelines)。

**2026 年 10 月 5 日周**

全局搜索

快速检索历史任务、对话结论与结果文件，随时回到上次中断的位置。

* 支持按任务标题、提问与智能体回答检索，高亮预览命中片段并点击 **Open at message** 直达对应消息。
* 支持按文件名搜索结果文件，在线预览、下载或跳回原任务。
* 支持按 **Tasks**、**Files**、**Projects** 或 **Only this project** 筛选，点击侧栏搜索框或按 **⌘K** / **Ctrl+K** 即可呼出。详见[管理与组织任务](/docs/tasks/organize-tasks)。

**2026 年 9 月 28 日周**

Target Atlas 靶点图谱应用

Target Atlas 在同一交互式科研应用中汇聚多源靶点证据。

* 整合来自 Open Targets、PubMed、GWAS Catalog、GTEx、Human Protein Atlas、CELLxGENE 与 ClinicalTrials.gov 的分子、功能、临床与文献证据。
* 所有证据指标归一至 0–1 量纲，支持实时调节权重并以交互式图表对比候选靶点。
* 支持导入自有数据叠加到疾病仪表盘与靶点档案中，并直接发起智能体对话分析。
* 在 BioAgent 首页展开 **BioAgent Apps** 即可打开。

**2026 年 9 月 7 日周**

新模型档位与子智能体

新增多种前沿模型选项，并支持通过子智能体并行处理复杂课题。

* 新增 GLM 5.3 与 GLM 5.3 Flash 模型选项。
* 新增 GPT 6 Astra 模型选项。
* 支持启用 Subagents（子智能体）。详见[模型与算力](/docs/features/models-and-compute)。

**2026 年 7 月 27 日周**

模型扩展、Auto 自动模式与邮件提醒

更多底层模型选择、无人值守推进长任务的自动模式，以及任务完成邮件提醒。

* 消息框模型菜单的 **Custom** 分组新增 Kimi K3 与 Claude Opus 5。
* 开启 **Auto** 后，BioAgent 可自行处理澄清问题与计划确认，避免长任务在中途停滞等待；任务启动前或运行中均可随时开关。对于高复杂度课题，亲自确认计划仍能获得最佳质量。详见[运行任务](/docs/tasks/run-a-task)。
* 点击消息框 **+ → Alerts** 设置邮件提醒，在任务完成、需要人工输入或执行失败时及时通知，并在设定时长后自动停止。
