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
Organization.settingsJson String @default("{}")   // {"only_admins_can_share_projects_with_workspace": boolean}
FLAG enable_team_sharing                           // 默认 false，与上游同为组织侧开关
```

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

A1 每轮把 `execution_trace/<machine_id>.ipynb` 落到 `out/<conversationId>/`，
附件列表过滤 `^execution_trace.*\.ipynb$`（与上游 `endsWith(".ipynb") && startsWith("execution_trace")` 一致），
下载复用现有 `/api/files/...`。先做「产物 + 可下载」，编辑器（`NotebookEdit`/`NotebookRun`）不在本阶段。

### 3.5 文件→步骤

读 `ProjectFile.sourceRef`（`agent-artifact:<id>` / `kernel-turn:<cid>`）反查产物行，
对外给 `task_link{projectId, conversationId}`；粒度到会话，不造步骤级字段。

## 四、批次与验收判据

| 批次 | 内容 | 验收 | 状态 |
|---|---|---|---|
| B1 | 文件级跨项目搬移 | `tests/files-cross-project-move.test.ts` 6/6；`api-route-smoke` 3/3 | **已落地** |
| B2 | `ArtifactShare` + 5 端点 + `/f/[shareId]` | 创建→公开读→撤销三态；非 grantee 拒绝；字节缺失判 `gone` | **已落地**（`tests/artifact-share.test.ts` 6/6） |
| B3 | `ProjectMember` + workspace-access + `enable_team_sharing` + 95 处判定收敛 | 每个改造面附 owner/editor/viewer/none 四态回归 | 待开工 |
| B4 | notebook 产物 + 附件过滤 | 一轮真实 A1 跑次产出 ipynb、可下载、不进附件列表 | 待开工 |
| B5 | `sourceRef` 读面 / task_link | 结果区点文件名能回到产生它的会话 | 待开工 |

批次之间互不阻塞，但 B3 必须在 B2 之后：分享的 `audience:"workspace"` 依赖 workspace access 才能算对人。

## 五、明确不做

- 文件夹与结果集的 SSE 搬移进度：我方没有进度面，先拒绝，不做事后半截。
- `jobs` / 计费路径的成员可见性：账本必须保持 owner-only，成员只影响读面。
- 上游 `chat-access` 任务交接：需要第二账号实测，未验，不落代码。

## 六、复算方式

```bash
cd E:/tmp/biomni-release
node -e "const m=JSON.parse(require('child_process').execSync('git show ba911dfc:docs/biomni-parity/evidence-20261124/deep-dive-manifest.json',{maxBuffer:1e8}));console.log(Object.keys(m.surfaces))"
grep -rn "project: { userId }" src/app/api src/lib --include=*.ts | wc -l   # 95
grep -rn "enable_" src/lib --include=*.ts -l | wc -l                        # 0
npx tsx --import ./scripts/test-env.ts --test tests/files-cross-project-move.test.ts
```
