# 上游 biomni.phylo.bio 登录态取证：结果区与协作五能力

> 第二轮。第一轮（`DEEP-DIVE-20261124-result-collab.md`）只能在**未登录**状态下读前端产物，五条结论里有两条标了"未证明"：笔记本导出的 UI 定位、登录态下的写入链路。本轮用真实账号登录后补齐，并推翻/修正了第一轮的两处推断。
>
> 取证时间：2026-11-24 19:15–21:40 (UTC+8)
> 账号：`iamliuchang@foxmail.com`（WorkOS 邮箱验证码登录），org `f6fe39fc-…`，`type=personal`，`role=admin`
> 仓库对照基线：`lcviovoiv-bot/bioagent` @ `ba911dfc`
> 全部写入动作均在账号持有人显式授权下执行，清单见 §7。

---

## 0. 一句话结论

上游这五项**都不是"有没有实现"的问题，而是"工作区类型允不允许"的问题**：

| 能力 | 真实形态 | 在 personal workspace 下的表现 |
|---|---|---|
| 执行笔记本 | 每会话固定路径 `/workspace/execution.ipynb`（沙箱内运行态文件） | 存在，但**不作为 result 注册、前端列表主动过滤、无导出入口** |
| 从文件定位计算步骤 | 结果行 `View source in trace` → 展开该消息的 tool 级步骤 | **可用**（实测点到） |
| 逐文件分享 | `artifact-shares` 独立实体（kind + artifact_id） | 接口 403，按钮不渲染 |
| 跨项目移动（任务） | 会话换 `project_id` | 入口在，但被 `has_active_work` 挡住 |
| 项目级邀请 | `projects/{id}/members` + `workspace-access` | 接口 403，面板不渲染；前端 predicate 硬性要求 `org.type ∈ {team, enterprise}` |

关键判据不是功能缺失，而是这条 predicate（见 §5，来自两份 chunk，逐字一致）：

```js
feature_flags.enable_team_sharing === true && (org.type === "team" || org.type === "enterprise")
```

本账号 `enable_team_sharing = true`，但 `org.type = "personal"` —— 所以**用户级 flag 全开也没用**。

---

## 1. 方法与环境

### 1.1 登录方式
- 浏览器：独立 profile `E:/work/chrome-bioagent`，Chrome 158，`--remote-debugging-port=9333`，后续所有脚本经 `connectOverCDP` 复用同一会话。
- **Google SSO 被拦**：`accounts.google.com/v3/signin/rejected`，文案「此浏览器或应用可能不安全」。原因是 Playwright 注入 `navigator.webdriver=true` + 调试端口，Google OAuth 风控直接拒绝。与站点无关。
- 改用 **WorkOS 邮箱验证码**（`signin.phylo.bio` 表单），一次通过，`api.phylo.bio/v2/auth/me` 返回 200。

### 1.2 必须记住的坑：**不能整页导航**
`page.goto('/files')` 会让 SPA 冷启动，冷启动期间 `DELETE /v2/auth/session` 被调用，**会话当场被注销**，随后跳登录页。第一轮记录的"会话过期"其实是这个自毁逻辑，不是超时。

正确姿势：
- 读接口用站内 `fetch(url, {credentials:'include'})`（同源 CORS 已放开）；
- 换页面只点站内链接（SPA 路由，不重载）；
- 抓真实请求头时先挂 `request` 监听再点击，而不是靠导航。

### 1.3 端点摸底
从 151 个已下载 chunk 里抽出 **128 个 `/v2/` 端点**（`api/endpoint-inventory.txt`），据此避免盲猜路径。盲猜的代价是：不存在的路径返回 404 无害，但**存在但路径错**会触发前端错误分支，间接导致登出。

---

## 2. 执行笔记本：`/workspace/execution.ipynb`

### 2.1 它是会话字段，不是产物
`GET /v2/agent/projects/{project_id}/sessions` 的每个会话都带：

```json
{ "session_id": "sess_4da391343890", "notebook_path": "/workspace/execution.ipynb", ... }
```

4 个会话实测 4/4 全部是这个值。同一响应里还有 `share_token / shared_at / share_mode / invited_emails / has_members` —— **分享是会话表的原生列**。

### 2.2 它被前端主动隐藏
文件聚合函数（chunk `9407` @12827）逐个 result 过滤：

```js
if (!n || !l || n.endsWith(".ipynb") && n.startsWith("execution_trace")) return []
```

也就是说：`execution_trace*.ipynb` 确实会出现在 results 数组里（否则不必过滤），但**不会进任何文件列表**。

### 2.3 没有"导出"入口
- 结果行只有三个按钮：`View source in trace` / `Download file` / `Delete file`（实测枚举，见 §3）。
- 下载通道是 `GET /v2/files/results/{result_id}/download` → 预签名 URL，**按 result_id 取**；而 notebook 位于 `/workspace`，不是 results 目录下的注册项（实测 `files/results?session_id=` 只返回 `answer.txt`），**取不到 result_id，也就没有下载路径**。
- 全量 chunk 里没有任何"Export notebook / downloadNotebook"文案或按钮。

### 2.4 「笔记」不是笔记本
右侧「笔记」面板读写 `GET|PUT /v2/sessions/{session_id}/notes`，其文件常量写死：

```js
let h = "execution_trace/NOTES.md"
```

实测：`PUT {content:"# trace probe…"}` → 200，回读一致，清空后为空。**但写入后 results 列表没有新增条目**（仍在会话工作区，不进 results）。面板空态文案「暂无笔记 / 为此会话添加笔记（支持 Markdown）」——这是**用户手写 Markdown**，不是自动生成的执行记录。

### 2.5 单元格级数据只属于 Notebook 执行器
消息 metadata 支持 `notebook_cells`，但本次 Bash 路线跑出来的 tool_calls 里 `notebook_cells` 长度为 0（实测 2 条 Bash 调用）。工具结果只带 `sandbox_metadata_id`（`sbh_…`）。

**裁定**：所谓"执行笔记本导出"在上游不存在独立功能。存在的是「每会话一个 `/workspace/execution.ipynb`」+「ipynb 可预览/可编辑的产物类型」+「Markdown 笔记落 `execution_trace/NOTES.md`」。第一轮的"零实现"结论对我方仍成立，但**对上游的描述要改成"运行态文件，无导出"**。

---

## 3. 从文件定位计算步骤：**已实现，tool 级**

结果面板行内按钮（`title` 属性枚举）：

| 按钮 | 行为 |
|---|---|
| `View source in trace` | 展开该文件所属消息的 trace 步骤（**实测**） |
| `Download file` | 走 result download |
| `Delete file` | 删除 |

点 `View source in trace` 后：URL 不变、无弹窗，中间消息区的 `Show traces` 展开为两条步骤（`Run python computation 48ms`、`Copy answer.txt to results folder 302ms`），每条还可再展开。

**溯源锚点是 `message_id`**：`GET /v2/files/results?session_id=` 返回的每个 result 都带

```json
{ "result_id": "621f1b23-…", "message_id": "msg_48b2361b89557be3", "file_path": "…/sessions/sess_4da391343890/answer.txt" }
```

粒度结论：**文件 → 消息 → tool 调用步骤**，不是"单元格"。这与第一轮从 chunk 里读到的 `task_link{project_id, session_id}` 一致。

---

## 4. 逐文件分享：实体齐全，被工作区类型挡住

### 4.1 接口契约（422 报错即文档）
```
GET /v2/artifact-shares?kind={session_result|project_file|project_upload}&artifact_id=…
```
- `kind` 缺失 → 422 `Field required`；非法值 → 422 枚举原文：`Input should be 'session_result', 'project_file' or 'project_upload'`
- `artifact_id` 缺失 → 422 `Field required`
- 带真实 `artifact_id`（上传件 `988353df-…`）→ **403 `Sharing is not enabled for this workspace`**

### 4.2 UI 入口存在，但 `fileSharing` 为空就不渲染
文件行组件（chunk `app/(app)/files/page` @110560）：

```js
q = fileSharing && M ? {
      artifact: { kind: "project_upload", artifactId: M },
      fileName: t.name, sharing: fileSharing, entryPoint: "uploads_sidebar"
    } : null
```

`openShareDialog` 由它触发，产物分享弹窗（chunk `6091` @6977/@24496）里有 `audience` radiogroup（workspace vs people）、`memberCount`、`canShareWithWorkspace`。

而 `fileSharing` 的取值来自 §5 那条 predicate —— personal workspace 下恒为空。

### 4.3 实测的会话级分享（对照组，成功）
```
POST /v2/agent/{session_id}/share
{ "include_files": true, "preview_file_ids": [], "active_file_id": null,
  "share_mode": "public", "invited_emails": [] }
→ 200 { "share_token": "share_2d1605df03e94dc899d3b1e14180a54d", "files_public": true,
        "shared_preview_file_ids": [], "shared_active_file_id": null,
        "share_mode": "public", "invited_emails": [] }
```
- 公开页 `https://biomni.phylo.bio/replay/{share_token}` —— **无 cookie 的 curl 返回 200**，HTML 里含会话标题。
- 公开 API `GET /v2/public/replays/{token}` → `{session, messages, total_messages}`，`session` 里带 `files_public / shared_preview_file_ids / shared_active_file_id / share_mode`。
- 埋点：`task_share_action_completed{action:"create_link"}`。
- 弹窗文案：「创建公开链接，让任何人无需登录即可查看此会话的回放」/ Access: `Anyone with the link` · `Only invited users` / `包含Biomni生成的文件`。

**这条对照组很重要**：会话级分享的字段（`include_files`）与我方 `ShareLink(conversationId, includeFiles)` **是同构的**。也就是说，逐文件分享不是"会话分享的增强"，而是另一个独立实体（artifact），两者并存。

---

## 5. 项目级邀请：personal workspace 下不可达

### 5.1 接口
```
GET    /v2/projects/{id}/members          → 403 Project sharing is not enabled for this workspace
GET    /v2/projects/{id}/workspace-access → 403 同上
PUT    /v2/projects/{id}/members          { user_id, role }      （前端已具备）
DELETE /v2/projects/{id}/members/{user_id}
PUT    /v2/projects/{id}/workspace-access { role }
PUT    /v2/organizations/{org_id}         { settings: { only_admins_can_share_projects_with_workspace } }
```

### 5.2 前端 predicate（两份 chunk 逐字一致）
```
tv = (feature_flags?.enable_team_sharing === true) && (org.type === "team" || org.type === "enterprise")
```
（`app/(app)/projects/[projectId]/tasks/[taskId]/page` 与 `app/(app)/files/page`）

设置页那个「仅管理员可分享项目」开关的可见条件是三重：
```
canManagePermissions = isTeamWorkspace && (owner || admin) && feature_flags.enable_team_sharing
```

### 5.3 账号实测
```json
"feature_flags": { "enable_team_workspaces": true, "enable_team_sharing": true,
                   "sandbox_egress_filter_enabled": false },
"orgs": { "f6fe39fc-…": { "role": "admin" } }
```
`org.type = "personal"`，`org.settings = {}`。→ 面板不渲染、接口 403。

**裁定**：项目级邀请**不是未实现**，是"团队工作区专属能力"。第一轮"零实现"的表述对我方代码成立（我方确实没有 `ProjectMember`），但把上游说成"有这功能"要加限定：**上游是 personal 直接禁用，不是人人可用**。

---

## 6. 跨项目移动：入口在，被"沙箱还活着"挡住

### 6.1 任务右键菜单（实测枚举）
`重命名` · **`移动到项目...`** · `移动到分组...` · `创建副本` · `Archive` · `删除`

### 6.2 禁用条件（chunk `app/(app)/layout` 反编译）
```js
V = ["pending","paused","completed","error"].includes(r.session_status)
      ? (r.has_active_work ? F("cannotMoveSandboxActive") : null)
      : F("pauseOrFinishFirst");
// V 非空 → menuitem disabled，并用 tooltip 显示 F("cantMoveTask") + V
```

即：**状态是 `completed` 也不算完**，只要容器还活着（`has_active_work`）就不许搬。这条产品规则比"状态机判定"严格得多。

### 6.3 实测过程
- 4 个会话 `has_active_work` 全为 `true`（刚跑完，容器未回收）→ 菜单项 `aria-disabled="true"`，气泡提示 `cannotMoveSandboxActive`。
- 约 40 分钟后 `sess_c130f406e64b` 变为 `active=false`，但侧栏数据未刷新，菜单仍禁用；切项目触发的重取没有生效（项目切换器不是 `role=menu`，脚本没打中）。
- **未取得移动的请求体**。任务行字段 `project_id` 是唯一的归属开关（`/v2/agent/projects/{pid}/sessions` 返回该列），所以移动语义应为"改 session.project_id"，但端点与报文未证。

---

## 7. 本轮对账号做的写操作（全部可回滚）

| 动作 | 结果 | 回滚方式 |
|---|---|---|
| 上传 `demo_degs.csv`（62 B）到 Quick Tasks | `file_id=988353df-…` | 删除该上传件 |
| 新建项目 `Second Project` | `proj_e8fe03dc8b` | 删除项目 |
| 新建任务「用 python 算 3×7×11 写入 answer.txt」 | `sess_4da391343890`，产出 `answer.txt`，`Bash`×2 | 删除会话 |
| 创建会话分享链接 | `share_2d1605df…`，公开页可达 | 弹窗里「撤销」 |
| 写笔记并在 4 秒后清空 | `PUT /v2/sessions/{sid}/notes` | 已还原为空 |

未改动：org 设置、`enable_team_sharing`、任何项目成员关系。

---

## 8. 与我方代码的对照（修正第一轮的三处）

| 项 | 上游 | 我方（`ba911dfc`） | 修正 |
|---|---|---|---|
| 会话分享 | `POST /v2/agent/{sid}/share` + `/replay/{token}` + `include_files` | `ShareLink(conversationId, includeFiles)` + `/share/[token]` | **同构，不算缺口**。第一轮把它当成"缺少逐文件维度"的证据，方向对但不能说会话分享缺失 |
| 逐文件分享 | 独立 `artifact-shares` 实体 | 无 artifact 实体 | 维持"缺实体"结论；补一条：即便补了实体，也要先有 team workspace |
| 从文件定位步骤 | 结果行 `View source in trace` | `ProjectFile.sourceRef` 有写无读 | 上游是**消息级**锚点（`message_id`），不是我方假设的 `sourceRef` 字符串 |
| 执行笔记本 | `/workspace/execution.ipynb`，无导出 | `src/`+`services/` 仅 2 处 `ipynb` 命中且都是抄来的技能正文 | "零实现"成立，但要写明上游也没有导出按钮 |
| 项目级邀请 | 有，但 `org.type ∈ {team,enterprise}` 才开 | 无 `ProjectMember` | 上游是"团队专属"，不是"通用能力" |

**根因不变**：我方只有 `ProjectFile` + 会话级 `ShareLink`，缺 artifact 实体与 `message_id` 级锚点。

---

## 9. 未闭环

1. **移动请求体**：`has_active_work` 长期为 true，侧栏未刷新，脚本未命中项目切换器；需要在容器回收后、用 `data-testid=project-sidebar-task-menu` 定位到 `active=false` 的行再取报文。
2. **真实 `.ipynb` 产物**：Bash 路线不产生 `notebook_cells`，需要走 Notebook 执行器（`NotebookEdit`/`NotebookRun`）或 pipeline-from-analysis 类任务，才能观测到 `execution_trace*.ipynb` 出现在 results 里的样子。
3. **双账号可见性**：`chat-access` 交接、成员加入后的读权限，需要第二个账号。
4. **person → team workspace 升级**：本轮没有改 `org.type`（属账号结构性变更，超出"改设置再复原"的授权）。因此项目成员面板的**实际 UI 仍未见到**，仅有 predicate 与 403 证据。

---

## 10. 证据文件

```
E:/work/ref-deep-20261124/api/
  endpoint-inventory.txt     128 个 /v2 端点（chunk 离线抽取）
  auth-status.json           登录探针：AUTH_OK + /v2/auth/me 实体
  probe1..probe6.json        首轮 401/403/422 与字段形状
  session-detail.json        会话消息 + result_files + notes 长度
  notes-probe.json           笔记写入/回读/清空全过程
  share-create.json          POST /share 的请求体与响应
  upload-net.json            upload/batch + upload/complete 报文
  move-net.json              空（移动未执行，见 §9.1）
  shots/*.png                16 张界面截图（结果行按钮、trace 展开、分享弹窗、笔记/计算面板、任务右键菜单）
```

截图与 25 MB 站点产物只留本地，不入仓库。
