# 结果区与协作能力：代码级盘点（2026-11-24，构建 f5463530）

只读盘点，未改任何代码。仓库 `E:/tmp/biomni-release` HEAD=`9895afbf`。

## 结论汇总

| 报告指控 | 代码层结论 | 证据 |
|---|---|---|
| 结果菜单缺「从文件定位计算步骤」 | **零实现** | `TaskDock.tsx:890-925` 菜单只有两项；`run-results.ts` 无 `stepId`/`producedBy`/`sourcePath` 之外的步骤关联字段；i18n 无「溯源/定位步骤」文案 |
| 结果菜单缺「单独导出执行笔记本」 | **零实现** | `src/app/api/**` 全仓 grep `ipynb\|notebook` 为 0；i18n 无「笔记本」文案；`PipelinesView.tsx` 里出现的 notebook 是技能说明文本，不是导出功能 |
| 逐文件分享 | **未实现** | `src/app/api/share/route.ts` 与 `[token]/route.ts` 只接 `conversationId`（2 处），无 `fileId` 粒度 |
| 双账号邀请与撤销 | **项目级未实现；组织级已实现** | `prisma/schema.prisma` 有 `OrganizationMember`(48) / `OrganizationInvitation`(63) / `ShareLink`(1263)，**没有** `ProjectMember`；`src/app/api/projects/**` 下无 member/invite 路由；组织级路由齐全：`/api/organizations/[id]/invitations`、`/invitations/[invitationId]`、`/invitations/accept`、`/invitations/lookup` |
| 跨项目移动 | **文件未实现；任务已实现** | 文件：`src/app/api/files/[id]/move/route.ts:19,26` 只收 `folderId` 且限定 `projectId: file.projectId`（同项目换目录）。任务：`BiomniShell.tsx:414,1067` 的 `moveTaskToProject` → `PATCH /api/conversations/[id] {projectId}`（`route.ts:176`）已可用。原判“无 moveToProject”只 grep 了 `src/app/api` 与 `src/lib`，漏了组件层；基线 9895afbf 已含该函数。 |
| 技能挂载后顶部不显示技能标签 | **前端缺陷** | 2026-11-24 16:02 实测：`clinical-trial-design-simulation` 挂载成功（提交按钮可用、A1 生成内容生效、产物落库），但 `topbarSkill` 为 `undefined`，标签栏没渲染 chip。不影响执行，影响可见性 |

## 结果区菜单的实际能力（实测 + 代码双证）

`verify27s.js` 抓到的菜单项：`全部打包下载（1 个文件）`、`复制文件清单`。
代码 `TaskDock.tsx` 的 `role="menu"` 内只有两个 `role="menuitem"`，分别调 `downloadZip()`、`copyList()`。

即结果区当前能做的只有：打包下载、复制清单、单件 `<a download>` 下载、预览。没有步骤溯源，没有 notebook 导出。

## 需要澄清的措辞差异

报告写「仍缺完整验收」，容易被理解为「功能在、只是没验」。实际盘点结果是：
- 逐文件分享、项目级邀请：**代码不存在**；跨项目移动：**文件不存在、任务已存在**（见文末「更正」）
- 结果区两项：**代码不存在**

组织级邀请/撤销是真实存在的，所以「双账号邀请与撤销」若要验收，应指向**组织维度**而非项目维度，且需要第二个真实账号（本次未执行，缺凭据）。

## 未执行的部分

- 双账号实测：缺第二个账号凭据，未做。
- 组织级邀请的端到端（发邀请→接受→撤销）：API 存在但未实跑，需要两个账号 + 邮件/链接通道。

## 更正（2026-11-24 19:20，上游站点取证轮）

- 「跨项目移动」原判**未实现**不成立。`moveTaskToProject` 在基线 `9895afbf` 就已在 `src/components/workbench/biomni/BiomniShell.tsx:414`，链路为 `PATCH /api/conversations/[id] {projectId}`（`src/app/api/conversations/[id]/route.ts:176`），侧栏右键菜单「移动到项目…」可用。缺的只有**文件/结果集**跨项目搬移（`/api/files/[id]/move` 仅支持同项目换目录）。
- 其余四项经上游站点实证与代码复核后维持：笔记本导出、逐文件分享、项目级邀请为零；从文件定位计算步骤为「数据写入、UI 未读」（`ProjectFile.sourceRef` 有写无读）。
- 上游对应实现与端点清单见 `docs/biomni-parity/DEEP-DIVE-20261124-result-collab.md`。
- 施工口径见 `docs/biomni-parity/ALIGN-CONFIG-20261124.md`：按上游字段名/枚举/默认值对齐的配置目标与批次。其中文件级跨项目搬移（B1）已落地，`/api/files/[id]/move` 现接受 `destProjectId`。

## 状态更新（2026-11-24 22:xx，B1–B5 落地后）

上文的缺口判定是对**当时 HEAD** 的事实记录，保留不动；这里只补「现在已补到什么程度」，
口径仍以 `docs/biomni-parity/ALIGN-CONFIG-20261124.md` 为准。

| 能力 | 上文判定 | 现在的状态 |
|---|---|---|
| 逐文件分享 | 代码不存在 | **已补**：`ArtifactShare`/`ArtifactShareFile` + 5 端点 + `/f/[shareId]`，四态与上游同名（`tests/artifact-share.test.ts`） |
| 项目级邀请 | 代码不存在 | **已补**：`ProjectMember` + members/workspace-access 六端点，个人工作区 403 同码（`tests/project-access.test.ts`）；分享面 UI 在 `/projects/[id]/settings`，侧栏项目菜单「分享项目」直达（`tests/project-sharing-ui.test.ts`） |
| 跨项目移动（文件） | 只支持同项目换目录 | **已补**：`destProjectId` + 字节搬迁（`tests/files-cross-project-move.test.ts`）；文件夹仍拒（上游是 SSE 进度流） |
| 跨项目移动（任务） | 已存在 | **已补闸门**：活跃 run / 非终态作业 → 409 `cannot_move_sandbox_active`（`tests/conversation-move-guard.test.ts`） |
| 执行笔记本导出 | 零实现 | **过滤已补、下载待补**：`execution_trace*.ipynb` 已按上游规则不进列表（`files/hidden-artifacts.ts`）；但 2026-11-25 第四轮实证推翻「上游无导出」——结果区有 `Execution Trace` 下载，走 `GET /v2/files/sessions/{id}/trace/download`。我方缺这一半（产线 `ProjectFile` 里 `.ipynb` 行数 0，不能查库拼），列 B4b |
| 从文件定位步骤 | `sourceRef` 有写无读 | **已补**：按上游 `message_id` 口径反查产出消息 + tool 级步骤（`tests/files-provenance.test.ts`） |

仍未做：双账号端到端邀请实测（缺第二账号凭据）；`chat-access` 任务交接（未验，不落代码）；
**成员侧共享项目发现与任务浏览**（需要放开 Conversation/Message/AgentRun 的读面，属语义裁决，
见 `ALIGN-CONFIG-20261124.md §五`；在此之前不给半截入口）。

## 新增缺口（2026-11-25，化学能力 / Swarm 轮）

完整取证见 `DEEP-DIVE-20261125-chemistry.md` 与 `evidence-20261125/chemistry-swarm.json`。

| 编号 | 层 | 缺口 | 现状 | 成本 |
|---|---|---|---|---|
| CH-1 | UI | 表格/网格内分子结构渲染 + `Structures` 列控 | 无此概念（`molecule-input.ts` 只校验 SMILES 文本） | 纯前端 |
| CH-2 | UI | 单元格内分子编辑（Ketcher 3.18 + `Keep values` 语义） | 无 | 纯前端，懒加载约 4.0 MB |
| CH-3 | UI | `3D structure` 视图 | 无 | 纯前端 |
| CH-4 | 工具 | 12 个化学 HPC 工具（openfold3/openfe/reinvent4/chemprop…） | 无，且与 `a1-capabilities.ts`「不复刻 GPU」冲突 | 需先改契约 |
| CH-5 | 工具 | `rdkit` 进 A1 沙箱 | 无 | 低（pip wheel，无 GPU） |
| CH-6 | 技能 | 22 条化学技能的执行载体 | 正文齐全、无载体（text-only） | 依赖 CH-5 |
| SW-1 | 编排 | Biomni Swarm（`agent_swarm`、父子 session 树、```swarm plan 块、child-tree/task-channel/workspace） | 零实现 | 大；且需把「无计划层」裁决改述为「单 agent / swarm 两态」——上游的计划是 `EnterPlanMode` 工具驱动的**会话级模式**，不是我们删掉的那张 `AnalysisPlan` 表，两者形态不同，不能据此推断「上游没有计划」 |

**抓取面缺口**：营销站 `phylo.bio` 与 `/blog` 从未进入抓取面（前两轮只有 `biomni.phylo.bio` + `api.phylo.bio`）。
Sanity 数据集 `68oocy6x/production` 公开可读，28 篇博文可整份枚举（`evidence-20261125/blog-inventory.json`）；
后续「今天有增量吗」应把该清单的 `_updatedAt` 与本地快照对比，而不是只看 app chunk 哈希。

## 状态更新（2026-11-25，并行五路合并后）

五个独立 worktree 同时推进，合并结果（`main` 依次为 `5b764d9c` → `63772878`）：

| 能力 | 上一轮判定 | 现在的状态 |
|---|---|---|
| 会话级 trace 下载（B4b） | 待开工，缺 A1 路径约定 | **已补**：`GET /api/files/sessions/[id]/trace/download`；单件 `.ipynb` / 多件 `.zip` / 无则 404 `trace_not_available`；定位顺序 = `ProjectFile` 行 → A1 workdir 列举（内核不可达视为「没有」，不报 500）。`tests/trace-download.test.ts` 5/5 |
| 成员侧共享项目发现与任务浏览 | 语义未裁决，不给半截入口 | **已补（只读）**：`conversation-access.ts` 单一判定 + `listWorkbenchTasksForViewer`；成员能读对话，**不能写、不能看账本**；`POST /api/chat` 对非 owner 403 `shared_task_read_only`。`tests/member-task-visibility.test.ts` 7/7 |
| 会话笔记 | 零实现 | **已补**：`Conversation.notes` + `notesUpdatedAt`、`GET/PUT /api/conversations/[id]/notes`、任务页笔记面板。偏差：存 DB，未镜像 `execution_trace/NOTES.md`。`tests/conversation-notes.test.ts` 8/8 |
| `flags` / `queue status` / 会话搜索 | 零实现 | **已补**：`/api/flags`（含 `enable_team_sharing` 取值）、`/api/queue/status`（`position` 恒 null，不编造）、`/api/conversations/search`（本人范围）。`tests/read-surface-endpoints.test.ts` 11/11 |
| 端点面覆盖盘点 | 无对照表 | **已补**：`ROUTE-COVERAGE-20261125.md` + `route-coverage.json`（128 条，covered 31 / partial 44 / absent 16 / internal 37，合计 128，不报单一百分比） |

仍未做（按优先级）：

1. **项目作用域错配（P0，写入路径）**：`ensureProject(userId)` 固定取 `createdAt` 最早的项目——
   用户新建 B 并邀请成员后，网页上传/新会话仍落 A，成员在 A 看到本以为是 B 的内容。
   修法要改调用方传显式 `projectId`，属写入面，需单独一批带回归。
2. 文件夹 / 结果集 SSE 搬移（仍显式拒绝 `folder_move_requires_stream`）。
3. `editor` 的写入（需先把引擎、作业、结算的归属人语义一次性改完）。
4. 会话分享的 `invited` 模式（公开链接可用；`access=invited` 仅落库，无受邀人校验）。
5. 双账号真实邀请 E2E（仍缺第二账号凭据）、`chat-access` 任务交接（未验）。
6. 化学 CH-1..CH-6、Swarm SW-1（见上一节；CH-2 需引入 Ketcher/Indigo 约 4 MB 依赖，属供应链决策）。
