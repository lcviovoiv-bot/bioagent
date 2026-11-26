# 配置对齐合同：把上游五能力翻译成 bioagent 的配置目标（2026-11-24）

来源：`DEEP-DIVE-20261124-result-collab.md`（站点实证）+ `evidence-20261124/deep-dive-manifest.json`
（`surfaces` 端点索引）+ 本机 `HEAD baab9036` 代码复核。

这份文档不是又一遍盘点，而是**可施工的配置目标**：上游用什么模型、什么字段名、什么枚举、什么默认值，
我方就落同样的东西。逐项给出「上游配置事实 → 我方目标 → 当前差集 → 批次」。

## 一、上游配置事实（逐字取自 surfaces，不转述）

| 能力 | 上游配置 |
|---|---|
| 执行笔记本 | 每任务产物 `execution_trace/<name>.ipynb`；`POST /v2/files/results/{result_id}/download`；`GET/PUT /v2/sessions/{id}/notes`（backed by `execution_trace/NOTES.md`）；符号 `NotebookEdit` / `NotebookRun` / `notebook_cells` |
| 文件→步骤 | `GET /v2/projects/{id}/project-files`（逐文件 provenance）；`/project-files/commits`（`author.session_id`）；分享产物带 `task_link{project_id, session_id}`；粒度到 session，不到工具调用 |
| 逐文件分享 | `artifact-shares` 四端点（GET 列表 / POST / DELETE / `GET /v2/shared/artifacts/{id}` 与 `/files/{index}`）；`kind ∈ session_result\|project_file\|project_upload`；`audience ∈ people\|workspace`；`state ∈ available\|gone\|revoked\|not_shared_with_viewer`；公开路由 `/f/:shareId`；组织开关 `settings.only_admins_can_share_projects_with_workspace` |
| 跨项目搬移 | `POST /v2/files/move-to-path {s3_key, dest_project_id, dest_path}`；文件夹 `folders/move/stream`（SSE）；结果集 `results/copy-to-uploads/stream`（SSE）；前端 `startMove/completeMove/failMove` |
| 项目级邀请 | `GET/PUT /v2/projects/{id}/members`、`DELETE .../members/{user_id}`；`GET/PUT/DELETE /v2/projects/{id}/workspace-access`（`{role, can_share_with_workspace}`）；`PATCH /v2/agent/{session_id}/chat-access`；可见性文案 `Everyone Viewer` / `Everyone Editor` / `Only people invited`；旗标 `enable_team_sharing` |

## 二、我方现状（已核，不是估计）

| 项 | 事实 | 位置 |
|---|---|---|
| 项目归属 | `Project` 只有 `userId`，无组织、无成员表 | `prisma/schema.prisma:451` |
| 归属判定扩散 | `project: { userId }` / 等价写法 **95 处** | `src/app/api/**`、`src/lib/**` |
| 会话分享 | `ShareLink{token, conversationId, userId, access, includeFiles, revokedAt}`，无 fileId/kind/audience | `prisma/schema.prisma:1263` |
| 公开读 | 只有 `/api/share/[token]`（会话重放），页面 `/share/[token]` | `src/app/api/share/[token]/route.ts` |
| 组织设置 | 无设置列、无 `settingsJson`，`Organization` 仅 id/name/slug/ownerUserId/status | `prisma/schema.prisma:39` |
| 旗标层 | `src/lib/**` 内 `enable_*` 命中 0；没有运行时旗标注册表 | — |
| 文件搬移 | `/api/files/[id]/move` 只收 `folderId`，且限定同项目 | `src/app/api/files/[id]/move/route.ts` |
| 溯源数据 | `ProjectFile.sourceRef` 三处写入、**全仓无读取点** | `files-publish.ts:97`、`artifact-publish.ts:95`、`kernel-artifacts.ts:202` |
| 笔记本 | 无生成/预览/导出；`captured-sessions/airway-20261109.ts:2151` 与上游技能正文里出现 `execution_trace/*.ipynb`，说明 A1 侧本就可能产出 | 同左 |

## 三、配置目标（字段名与上游同义，不另创词汇）

### 3.1 项目协作

```
Project.workspaceAccess  String @default("")      // "" = Only people invited | "viewer" | "editor"
ProjectMember { projectId, userId, role("viewer"|"editor"), createdAt, @@unique([projectId,userId]) }
Organization.type        String @default("team")  // personal | team | enterprise（本表行由「创建团队」产生）
Organization.settingsJson String @default("{}")   // {"only_admins_can_share_projects_with_workspace": boolean}
FLAG enable_team_sharing                           // 默认 true；真正挡住分享的是 org.type === "personal"
```

> 修正（第三轮实证 `b157c4ad`）：旗标默认**不是** false。上游账号实测
> `feature_flags.enable_team_sharing === true && org.type ∈ {team,enterprise}` 才放行，
> 个人工作区是被 `org.type` 挡的（403 `Sharing is not enabled for this workspace`）。
> 照抄 predicate，不把旗标写成第二个权限源。

判定收敛：新增 `src/lib/projects/access.ts::resolveProjectAccess(userId, projectId)` → `owner|editor|viewer|none`，
把 95 处 `project: { userId }` 逐面替换。**这是安全语义变更，必须一个面一批、带回归测试**，不做一次性大改。

### 3.2 产物分享

```
ArtifactShare {
  id, kind("session_result"|"project_file"|"project_upload"),
  audience("people"|"workspace"), granteeUserIds(String @default("[]")),
  sharedByUserId, state("available"|"revoked"), revokedAt?, createdAt, updatedAt
}
ArtifactShareFile { shareId, index(Int), fileId }
```

读时按 `state` 派生 `gone`（行还在、字节没了）与 `not_shared_with_viewer`（非 grantee），
上游四态不改名。公开面：`GET /api/shared/artifacts/[shareId]`、`GET /api/shared/artifacts/[shareId]/files/[index]`、页面 `/f/[shareId]`。
`ShareLink`（会话分享）保留，两条通道并存 —— 上游也是如此（`TaskShareButton` 与 artifact share 互不替代）。

### 3.3 跨项目搬移

已落地 B1：`POST /api/files/[id]/move {destProjectId, folderId?}`，接受 `dest_project_id` 别名，
文件夹显式 `folder_move_requires_stream`（我方无 SSE 进度面，不假装成功）。

### 3.4 笔记本

> **第四轮实证（2026-11-25，推翻 `b157c4ad` 的「无导出入口」）**：上游结果区有下载下拉
> `All as ZIP` + `Execution Trace`（结果面板模块 chunk 7106）。端点
> `GET /v2/files/sessions/{session_id}/trace/download` 直接返回 `.ipynb`（多机时 `.zip`），
> 文件名取 `Content-Disposition`，兜底 `execution_trace_{sid}.ipynb`；404 时 toast
> 「Trace not available yet / 首次代码执行完成后可用」。所以它是**会话级 trace 下载**，
> 不是 result 级导出，也不是「零实现」。`b157c4ad` 那轮漏抓了结果面板模块（当日全包
> `View source in trace` = 0，而截图里确有该 tooltip）。

列表过滤这一半仍然成立、已落地：结果数组里会出现 `execution_trace*.ipynb`，但前端按
`endsWith(".ipynb") && startsWith("execution_trace")` 把它排除在任何文件列表之外
（我方 `src/lib/files/hidden-artifacts.ts` 同条件）。

**没做的一半**：会话级 trace 下载。障碍不在 UI —— 产线 `ProjectFile` 里 `.ipynb` 行数为 **0**，
说明我方根本没有把执行笔记本落成产物，不能靠查库拼下载。要做必须走 A1 内核按
conversation 直取（`downloadKernelFile` / workdir 列表都在，缺的是「哪条路径算笔记本」的
约定与 A1 侧确认），而且上游 404 的语义是「首次代码执行完成后才有」。
列为 B4b，未开工前不造按钮。

### 3.5 文件→步骤

> 修正（第三轮实证 `b157c4ad`）：上游的锚点是 **`message_id`**，不是 `sourceRef` 字符串
> （`files/results` 每个 result 带 `{result_id, message_id, file_path}`，点 `View source in trace`
> 就地展开**该消息**的 tool 级步骤）。我方没有 message 列，改用助手消息 payload 反查：
> `artifacts[].fileId` 命中即产出轮，`traceEvents` 就是步骤 —— 读时不加列、不回填历史。

对外 `GET /api/files/[id]/provenance` → `{conversationId, messageId, taskName, sourceRef, steps[]}`；
文件菜单「在轨迹中查看来源」展示步骤并给「打开任务」深链 `/workbench/t/<conversationId>`。
找不到产出消息时 `messageId: null`、`steps: []`，不编造。

## 四、批次与验收判据

| 批次 | 内容 | 验收 | 状态 |
|---|---|---|---|
| B1 | 文件级跨项目搬移 | `tests/files-cross-project-move.test.ts` 6/6；`api-route-smoke` 3/3 | **已落地** |
| B2 | `ArtifactShare` + 5 端点 + `/f/[shareId]` | 创建→公开读→撤销三态；非 grantee 拒绝；字节缺失判 `gone` | **已落地**（`tests/artifact-share.test.ts` 6/6） |
| B3 | `ProjectMember` + workspace-access + `enable_team_sharing` + 归属判定收敛 | 每个改造面附 owner/editor/viewer/none 四态回归 | **已落地**（`tests/project-access.test.ts` 6/6、`tests/workspace-config-migration.test.ts` 5/5） |
| B3c | 分享面 UI：`/projects/[id]/settings` + 侧栏「分享项目」 | 三档可见性与上游同值同名、403 整块不渲染、非 owner 只读 | **已落地**（`tests/project-sharing-ui.test.ts` 6/6） |
| B3b | 任务移动 `has_active_work` 拦截 | 活跃 run / 非终态作业 → 409 `cannot_move_sandbox_active` | **已落地**（`tests/conversation-move-guard.test.ts` 5/5） |
| B4 | notebook 过滤（上游无导出） | `execution_trace*.ipynb` 不进列表、字节仍可下载 | **已落地**（`tests/files-provenance.test.ts` 覆盖过滤判定） |
| B4b | 会话级 trace 下载（`GET /api/files/sessions/[id]/trace/download`） | 有笔记本 → `.ipynb`（多机 `.zip`）+ `Content-Disposition`；无 → 404 `trace_not_available` | **已落地**（`tests/trace-download.test.ts` 5/5） |
| B5 | `message_id` 级溯源 | 结果行能给产出消息 + tool 级步骤，无产出轮不编造 | **已落地**（`tests/files-provenance.test.ts` 4/4） |
| B6 | 成员侧共享项目发现 + 任务只读浏览 | owner/editor/viewer 三态可读；非 owner 写入 403 `shared_task_read_only`；账本不外露 | **已落地（只读）**（`tests/member-task-visibility.test.ts` 7/7） |
| B7 | 会话笔记（上游 `GET/PUT /v2/sessions/{id}/notes`） | GET/PUT 往返；他人 404；超限 413；迁移幂等 | **已落地**（`tests/conversation-notes.test.ts` 8/8）；偏差：存 DB，未镜像 `NOTES.md` |
| B8 | `flags` / `queue status` / 会话搜索 | 三端点只读、按用户隔离、不编造排队位次 | **已落地**（`tests/read-surface-endpoints.test.ts` 11/11） |
| B9 | 写入路径的项目作用域（P0 错配） | 上传 / 新会话 / 数据集 / 作业接受显式 `projectId`；未给才落最早项目；不可写 404/403 而不静默改投 | **已落地**（`tests/project-scope-write.test.ts` 7/7） |
| B10 | 文件目录面：目录树 / 文件重命名 / 批量删除 | 树按 relPath 聚合、逐条判权；重命名同步 `relPath` 末段；批量删除原子且上限 100 | **已落地**（`tests/files-directory.test.ts` 12/12） |
| B11 | 文件搜索 | `GET /api/files/search`，名字/路径大小写不敏感，范围=自己可读，空 q 回空数组 | **已落地**（`tests/files-search.test.ts` 8/8） |
| B12 | 目录级打包下载 | `GET /api/projects/[id]/files/archive`，zip 内保留相对路径，超限报错不截断 | **已落地**（`tests/folder-archive.test.ts` 8/8） |
| B13 | 用户级记忆（`GET/PUT /api/users/me/memory`） | 单条文本、上限 8000；非空时真实注入 A1 系统提示，`BIOMNI_USER_MEMORY_INJECT=0` 可关 | **已落地**（`tests/user-memory.test.ts` 13/13）；偏差：只存最新一条，无历史版本 |
| B14 | 化学结构列（CH-1 前半截） | 列嗅探 + 控件 + 单元格契约；无渲染器时退化文本并给原因 | **已落地（渲染器待接）**（`tests/chem-structure-columns.test.ts` 15/15） |
| B15 | 目录重命名（有界同步） | 受影响行 ≤500 同步改名并同步 relPath 前缀；超界 409 `folder_rename_requires_stream`，一条都不改 | **已落地**（`tests/folder-rename.test.ts` 9/9） |
| B16 | 服务条款接受记录 | 版本化、幂等、只记 userId+version+acceptedAt；版本不符 400 | **已落地**（`tests/user-tos.test.ts` 11/11） |

批次之间互不阻塞，但 B3 必须在 B2 之后：分享的 `audience:"workspace"` 依赖 workspace access 才能算对人。

**B3 的一个现实约束（未变）**：`project: { userId }` 全仓 95 处，本批只收敛了
「文件字节读面（`/api/files/[...path]`、`files/archive.ts`）」「分享创建/读取」「任务移动目标项目」
这三类；其余写面（作业派发、计费、上传落位）保持 owner-only —— 成员是读面语义，
不是把账本也开放。逐面替换的清单式收敛不追求一次改完。

## 五、明确不做

- 文件夹与结果集的 SSE 搬移进度：我方没有进度面，先拒绝，不做事后半截。
- `jobs` / 计费路径的成员可见性：账本必须保持 owner-only，成员只影响读面。
- 上游 `chat-access` 任务交接：需要第二账号实测，未验，不落代码。
- **成员侧「共享项目」的发现与任务浏览**：~~单独开一批做~~ → **已按 B6 落地（只读）**。
  口径：成员能读对话内容，不能写，不能看账本；`editor` 本轮也只读，因为引擎/作业/结算
  整条写链仍按 `Conversation.userId` 归属，半截放开会把消息写进别人的线程、把账单挂到读的人头上。
  写面留给「写路径整体改归属」那一批。

- **化学结构渲染器**：只落了「列嗅探 + 单元格契约 + 降级」，Ketcher/Indigo 本体没接 ——
  本机五个并行 worktree 共用一份 `node_modules`，装包会污染其它工作树；渲染失败必须退文本，
  所以没有渲染器时它就是文本，不宣称「已支持分子渲染」。
- **3D 结构视图**：上游在缺数据时也是 `unavailable3dReason`，我方直接不暴露该选项。
- **云存储导入（`/v2/cloud-storage/*` 4 条）**：需要 OAuth/STS 与外部网络出口，属合规评审面，不做半截。
- **更新日志（`/v2/changelogs*` 3 条）**：需要内容运营流程（谁写、何时发），不是代码缺口。
- **span 级 trace 视图 / `/v2/analytics/*` / `/v2/mcp/admin/servers`**：证据只到「观测到路由」，
  没有字段级报文，按本项目规则不猜实现。
- **文件夹移动 / 结果集搬移**：上游是 SSE 流式进度，我方没有进度面，继续显式拒绝
  `folder_move_requires_stream`；目录重命名已用「有界同步 + 超界拒绝」的方式补上（W12）。

## 六、复算方式

```bash
cd E:/tmp/biomni-release
node -e "const m=JSON.parse(require('child_process').execSync('git show ba911dfc:docs/biomni-parity/evidence-20261124/deep-dive-manifest.json',{maxBuffer:1e8}));console.log(Object.keys(m.surfaces))"
grep -rn "project: { userId }" src/app/api src/lib --include=*.ts | wc -l   # 95
grep -rn "enable_" src/lib --include=*.ts -l | wc -l                        # 0
npx tsx --import ./scripts/test-env.ts --test tests/files-cross-project-move.test.ts
```
