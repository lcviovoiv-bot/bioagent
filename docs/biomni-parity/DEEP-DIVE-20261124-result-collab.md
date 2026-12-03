# 深挖报告 · 结果区与协作五能力：站点实证 vs 我方代码（2026-11-24）

## 目标

本轮回答一个问题：**「执行笔记本导出 / 从文件定位计算步骤 / 逐文件分享 / 跨项目移动 / 项目级邀请」这五件事，上游 Biomni 站点到底有没有，我方代码里是不是真为零。**

方法上刻意分开两半：先用未登录可达的公开前端产物（RSC 首屏、路由 page chunk、webpack 懒加载 chunk 全量 192 个文件 / 25.2 MB）把参考站的接口形状与 UI 语义钉死，再回到仓库 `lcviovoiv-bot/BioGenius`（HEAD `baab9036`）逐项比对。**不把站点的业务文本当成我方实现，也不把"能 grep 到同名函数"当成功能可用。**

机器可读证据：`docs/biomni-parity/evidence-20261124/deep-dive-manifest.json`（192 个抓取文件的路径/字节/sha256 + 五类能力的端点索引与前端符号）。

## 范围与前置条件

```text
target:        https://biomni.phylo.bio（前端）/ https://api.phylo.bio（私有 API 实际基址）
account/tenant: 参考站个人组织；本轮会话已过期（见「边界」）
in scope:      公开静态产物（HTML / RSC / 全部客户端 chunk）、我方代码与 Prisma schema
out of scope:  需要登录的读写实测、其他租户、上游私有服务端源码、billing
write policy:  完全只读；本轮零写入、零对象创建
authorization: 站点只做公开静态产物分析；账号侧不重放凭据
```

## API / 页面

### 1 执行笔记本（execution trace notebook）

前端把 `execution_trace*.ipynb` 当作**每任务自带产物**，并且在聊天附件里显式过滤掉它们：

```text
chunks/__next_static_chunks_9407-*.js
if(!n||!l||n.endsWith(".ipynb")&&n.startsWith("execution_trace"))return[]
→ 其余结果被映射成 {attachment:{file_id, file_name, s3_path, mime_type, file_size}, taskId, taskTitle, folder}
```

同一目录还承载会话笔记，硬编码路径就在 notebook 目录下：

```text
chunks/__next_static_chunks_3852-*.js
let h="execution_trace/NOTES.md";
GET/PUT /v2/sessions/{id}/notes
GET /v2/files/results/{id}/download  → {download_url}（预签名，1h）
```

工具面另有两个 notebook 原语，说明站点是**真在会话里编辑/执行单元格**：

```text
new Set(["NotebookEdit","NotebookRun"])
insert_cell/replace_cell/delete_cell → NotebookEdit；action=all|cellIds → NotebookRun
消息 metadata 里带 notebook_cells
```

我方仓库里作为「上游技能正文」被抄下来的那段，反向印证了同一路径（`src/lib/biomni/skills-content.ts:13`）：

```text
python3 "$SKILL_DIR/scripts/extract_trace.py" /mnt/results/execution_trace/*.ipynb \
  --transcript /mnt/results/execution_trace/transcript.jsonl --out "$REPORTS/steps.json"
```

### 2 从文件定位计算步骤（file → task/session 溯源）

文件版本列表的「作者」列本身就是跳转锚点：

```text
chunks/app_(app)_files_page-*.js  eI()
author.kind==="user" ? "Direct change"
: author.session_project_id ? <a href="/projects/{session_project_id}/tasks/{session_id}">
    {author.session_name ?? "Open session"}
```

结果区按任务分组，组头带任务链接：

```text
chunks/__next_static_chunks_7008-*.js
map.set(sessionId, { id, title: row.taskTitle, files:[...], task:{ href:"/projects/{pid}/tasks/{sid}" } })
```

对外分享的产物里，溯源字段是一等公民：

```text
chunks/__next_static_chunks_6091-*.js
task_link: { org_id?, project_id, session_id } | null
file: { index, kind, name, mime_type, size_bytes, updated_since_shared, made_at, task_name, project_name, task_link }
```

粒度说明：站点产品面上是**到任务（session）**，不是到单次工具调用；真正的「步骤级」拆解靠 skill 侧的 `extract_trace.py` 把 ipynb 摊成 `steps.json`。

### 3 逐文件分享（artifact share）

这是一整套独立资源，不是会话分享的附属开关：

```text
GET  /v2/artifact-shares?kind={session_result|project_file|project_upload}&artifact_id={id}
POST /v2/artifact-shares        { kind, artifact_id(s), audience:"people"|"workspace", grantee_user_ids:[...] }
DELETE /v2/artifact-shares/{shareId}        → { state:"revoked" }
GET  /v2/shared/artifacts/{shareId}         （公开读）
GET  /v2/shared/artifacts/{shareId}/files/{index}
```

响应模型与状态机（同文件）：

```text
share: { share_id, files:[{index,kind,name,mime_type,size_bytes,updated_since_shared,made_at,task_name,project_name,task_link}],
         audience, grantee_user_ids, shared_by_user_id, created_at, updated_at, revoked_at,
         file_count, gone_count, can_copy, state }
state ∈ available | gone | revoked | not_shared_with_viewer
```

公开落地页是独立路由（不是会话页参数）：

```text
chunks/__next_static_chunks_1406-*.js  appManifest: {"path":"/f/:shareId","paramNames":["shareId"]}
page chunk: app/(app)/f/%5BshareId%5D/page-f8109c8bee562d14.js（55,924 B）
文案命名空间 artifactShare.page：sharedByLabel / detailsFile / madeAt / madeIn / project /
  detailsScope=onlyThisFile|onlyTheseFiles / arrivalFilesFrom / fileOf
```

会话内的分享仍是另一条通道（`TaskShareButton` → `shareSession` / `shareThisSession`），与逐文件分享并存、互不替代。项目与工作区是否可分享还受组织开关约束：`PUT /v2/organizations/{id}` `{settings:{only_admins_can_share_projects_with_workspace}}`。

### 4 跨项目移动

文件的跨项目移动是同一条接口带 `dest_project_id`，不是"先下载再上传"：

```text
POST /v2/files/move-to-path
  { s3_key, dest_project_id|null, dest_path }
POST /v2/files/folders/move/stream  (SSE)
  { source_project_id|null, source_path, folder_name, dest_project_id|null, dest_path }
POST /v2/files/results/copy-to-uploads/stream  (SSE)
  { session_id, source_path, result_ids[], folder_names[], dest_project_id|null, dest_path }
```

前端不是单发请求，而是带进度状态机（`startMove/completeMove/failMove`，`operation: move|copy`，`progress/totalFiles/copiedFiles`），文件与文件夹两条分支都走同一个 store。任务（会话）层面的跨项目移动也并存：`onMoveToProject`、i18n `moveToProject` / `cantMoveTask`。

### 5 项目级邀请（project members + workspace access）

```text
GET    /v2/projects/{id}/members                → { members: [...] }
PUT    /v2/projects/{id}/members                { user_id, role }      ← 加人/改角色
DELETE /v2/projects/{id}/members/{userId}                              ← 撤权
GET    /v2/projects/{id}/workspace-access       → { role, can_share_with_workspace }
PUT    /v2/projects/{id}/workspace-access       { role }
DELETE /v2/projects/{id}/workspace-access
```

UI 语义齐全：访问卡片（`data-testid="project-access-card"` / `project-access-row`）、三种可见性文案 `Everyone Viewer` / `Everyone Editor` / `Only people invited`、成员选择器从组织成员里筛（已加入的排除）、埋点 `project_share_action_completed{action: add_people|change_role|remove_person|change_workspace_access}`，并受旗标 `enable_team_sharing` 控制。旁边还有任务级交接：`PATCH /v2/agent/{sessionId}/chat-access {target_user_id}`。

## 实测

1. 首页 + 9 条路由 + 4 条嵌套路由取 RSC 首屏，收集 `/_next/static/**` 直引 78 个 chunk。
2. 解析 webpack runtime 的 `a.u=e=>…` 映射，枚举出构建里**全部** 74 个异步 chunk 并下载（17 MB），确认没有"页面没加载所以没看到"的漏项。
3. 逐 chunk 做有界窗口扫描（Node 脚本，避免 grep 截断超长单行），定位上述 5 类能力的接口字符串、Zod 模型、i18n key、埋点名。
4. 回到本地仓库按同一 5 项做代码审计：路由清单、Prisma 模型、UI 菜单项、调用方反查。

## 结果

参考站五能力**都存在**，且都不是"路由存在但没接"：接口、模型、UI 文案、埋点、公开页同批可见。

我方代码裁定：

| 能力 | 参考站证据 | 我方代码现状 | 裁定 |
|---|---|---|---|
| 执行笔记本导出 | `execution_trace*.ipynb` 每任务产物 + `/v2/files/results/{id}/download` + notebook 预览/编辑（`NotebookEdit`/`NotebookRun`/`notebook_cells`） | `src/` `services/` `scripts/` 里 `ipynb` 仅 2 处命中，均为抄来的上游技能正文；无生成、无预览、无导出 | **零实现** ✔ |
| 从文件定位计算步骤 | 文件版本作者直链 `/projects/{pid}/tasks/{sid}`；结果按任务分组带 href；分享产物含 `task_link{project_id,session_id}` | 有数据锚点：`ProjectFile.sourceRef = agent-artifact:<id>` / `kernel-turn:<cid>`（`files-publish.ts:97`、`artifact-publish.ts:95`、`kernel-artifacts.ts:202`）；但**全仓无任何读取/展示点** | **数据半成品，UI 零实现** ✔ |
| 逐文件分享 | `/v2/artifact-shares`（kind/audience/grantee/revoked）+ 公开页 `/f/{shareId}` + `/v2/shared/artifacts/{id}` | `ShareLink`（`schema.prisma:1263`）只有 `conversationId + includeFiles:Boolean`；`/api/share` 只认 `conversationId`（`route.ts:24,48-60`）；公开页只有 `src/app/share/[token]` | **零实现** ✔ |
| 跨项目移动 | `move-to-path{dest_project_id}` + 文件夹 SSE + 结果 SSE copy | **文件**：`/api/files/[id]/move` 只收 `folderId`，且 `where:{id:folderId, projectId:file.projectId}`（`move/route.ts:17-26`）→ 同项目换目录；UI 该接口唯一调用方是上传落位（`FilesView.tsx:182`）<br>**任务**：`moveTaskToProject` 已存在（`BiomniShell.tsx:414`）→ `PATCH /api/conversations/[id] {projectId}`（`route.ts:176-180`），右键菜单「移动到项目…」可用 | **文件零实现；任务已实现** ⚠ 需纠错 |
| 项目级邀请 | `/v2/projects/{id}/members` GET/PUT/DELETE + `/workspace-access` + `enable_team_sharing` | 无 `ProjectMember` 模型（grep 计数 0）；`src/app/api/projects/` 仅 `route.ts`、`[id]/route.ts`；只有组织级 `OrganizationMember`/`OrganizationInvitation` 及四条邀请路由 | **项目级零实现；组织级完整** ✔ |

附带发现（与第 1、3 项同源、本轮未单列验收）：我方 `/files?view=published` 是空壳，标题写"项目内所有任务共享的版本化结果"但计数硬编码 0，对应站点的 `/v2/projects/{id}/project-files/{proposals,publications,commits,unpublish}` 一整套发布/版本/提交面。

## 结论

- 用户列的五项，**四项半**站得住：笔记本导出、逐文件分享、项目级邀请三项确为零；「从文件定位计算步骤」是"数据写了、界面没读"的半实现；**「跨项目移动」不能整句判零** —— 任务跨项目移动在我方已有可用链路，缺的只有文件（和结果集）跨项目搬移。
- 仓库内 `docs/biomni-parity/CAPABILITY-GAPS-20261124.md` 对第 4 项的「未实现 / 无 `moveToProject`」结论，是只 grep 了 `src/app/api` 与 `src/lib` 得出的，漏了 `src/components/workbench/biomni/BiomniShell.tsx`。该文件在文档所称基线 `9895afbf` 中同样已含该函数（`git show 9895afbf:… | grep -c moveTaskToProject` = 2），属**盘点口径错误**，非版本差异。
- 五项里四项依赖同一个缺失的地基：**没有"产物"这个概念**。站点有 artifact（`session_result|project_file|project_upload`）+ share + task_link + project access 四个正交实体，我方只有 `ProjectFile` + 会话级 `ShareLink`，因此逐文件分享、跨项目移动、步骤溯源都无法在现有模型上"顺手补按钮"，得先补实体。

## 边界

- **登录态已失效**：带既有 profile 打开 `biomni.phylo.bio` 被重定向到 `signin.phylo.bio`（WorkOS），页内 `fetch` 到 `api.phylo.bio` 全部 `Failed to fetch`；`curl https://api.phylo.bio/v2/auth/me` → `401`（116 B）。因此**本轮所有结论来自公开前端产物 + 我方代码，没有一条来自登录后的接口响应**。
- `/v2/redoc`、`/v2/openapi.json`、`/v2/docs` 均 `404`（92 B）→ 无公开 API 文档可交叉验证，字段形状只能从客户端 Zod 模型反推。
- 站点的 i18n 词典服务端渲染，客户端 chunk 里只有 key（如 `artifactShare.page`、`moveToProject`）；**"执行笔记本导出"是否存在一个独立按钮字符串，本轮未证明**。已证明的是：notebook 是每任务产物、可下载、可预览可编辑。该项的"控制点位置"标注为未验。
- 未做任何写入实测（分享创建、加人、移动）。这些都需要登录态 + 第二个账号，且会改变站点数据。

## 清理

```text
无写入，无需清理
本地仅新增只读快照：E:/work/ref-deep-20261124/
Chrome 以 headless + 既有 profile 启动，脚本结束即 close，无残留进程
```

## 证据

```text
站点侧（本轮抓取，192 文件 / 25,205,831 B）
  html/*.html                          13 个路由首屏（含 RSC flight payload）
  chunks/                              78 个首屏直引 chunk + 7+7 个路由 page chunk
  chunks_lazy/                         74 个异步 chunk（webpack a.u 全量枚举，无漏项）
  chunks/chunkfiles.txt                chunk 文件名映射产物
  scripts/{chunkmap,scan,manifest,auth-check}.js
  scan.txt                             有界窗口扫描结果
  → 仓库内：docs/biomni-parity/evidence-20261124/deep-dive-manifest.json

我方代码（HEAD baab9036，与远端 main 同 sha）
   prisma/schema.prisma:1263                     ShareLink（无 fileId）
   src/app/api/share/route.ts:25,53              conversationId only
   src/app/api/files/[id]/move/route.ts:19,26    同项目 folderId
   src/app/api/conversations/[id]/route.ts:176  任务跨项目（已实现）
   src/components/workbench/biomni/BiomniShell.tsx:414,1067  moveTaskToProject
   src/lib/files-publish.ts:97                   sourceRef 写入
   src/lib/agent/runtime/artifact-publish.ts:95  sourceRef=`agent-artifact:<id>`
   src/lib/agent/biomni/kernel-artifacts.ts:202  sourceRef=`kernel-turn:<cid>`
   （全仓无 sourceRef 读取点；无 ProjectMember；无 ipynb 生成）
```

## 未做

- 登录态下的 `/v2/artifact-shares` 实跑（创建→公开页打开→撤销），需账号持有人重新 SSO。
- 第二个账号的双向验证（任务交接 `chat-access`、项目成员加入后可见性）。
- 结果区「笔记本导出」按钮的 UI 定位（i18n 服务端化，客户端只留 key）。
- 我方代码修改：本轮只读，未动 `src/`、`prisma/`、`services/`；仓库内仅新增本报告与证据清单。
