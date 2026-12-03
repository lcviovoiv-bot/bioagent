# 上游端点面覆盖对照（2026-11-25）

- 基线：`a3fdecee`（`align/w5-route-coverage` worktree，只读盘点，未改 `src/`）
- 上游输入：`docs/biomni-parity/evidence-20261124/auth-evidence.json` 的 `endpoints`（`captured_at` 2026-11-24T12:55:15Z，`api_base=https://api.phylo.bio`）
- 我方输入：`find src/app/api -name route.ts`（181 个 route 文件）+ 每个文件的 `export async function GET|POST|PUT|PATCH|DELETE`
- 机器可读版本：`docs/biomni-parity/route-coverage.json`（逐条 128 条，字段 `path/count/status/ours/note`）

> 全篇不报单一百分比总分，只报四类计数。上游 128 条是**前缀聚合**（例如 `/v2/agent/` 的 111 次包含 `/v2/agent/{sid}/…` 的详情、消息流、改名、分享），不是 128 个精确端点；对照时按「该前缀代表的端点族」判断。

## 一、分类口径

| 状态 | 定义 | `ours` 约束 |
|---|---|---|
| `covered` | 我方有等价语义端点 | 必须非空 |
| `partial` | 只覆盖一部分：缺方法、缺粒度（如只有整会话分享、没有逐文件）或能力以非端点形态存在 | 可为空，空时在 `note` 写明能力落在哪 |
| `absent` | 无对应实现且用户可见 | 必须为空 |
| `internal` | 上游自己的运维/商业面，我方不该实现：`license/*`、`kyc/*`、`product-analytics/*`、`analytics/*`、`admin/*`、`auth/workos/*`、`dictation/*`、`surveys/*`、`redoc`、`queue/*`（内部队列探针）、`public-platform-notice`、`changelog-imports/*` | 必须为空 |

补充约定：

1. `ours` 只列 `/api` 路由文件与方法；服务端组件、lib 内编译期目录、环境变量开关不算端点，写进 `note`（本表因此有 2 条 `partial` + `ours: []`：`/v2/pipelines/catalog`、`/v2/apps/available`）。
2. `internal` 不因为「我方也做后台」而改判：`/api/ops/*` 是我方自建运营台，与上游 128 条前缀无对应关系，不回填到本表。
3. `covered` 允许路径不同（`/v2/artifact-shares` ↔ `/api/artifact-shares`），不允许语义不同。

## 二、四类计数

| covered | partial | absent | internal | 合计 |
|---:|---:|---:|---:|---:|
| 40 | 40 | 11 | 37 | 128 |

> 2026-11-25 合并后复核：本波四路代码（trace 下载 / 成员只读 / 会话笔记 / flags·queue·搜索）
> 落地后改判 5 条，计数由 `27/45/18/38` 变为 `31/44/16/37`（合计仍 128）。
> 改判明细：`/v2/sessions/` absent→covered、`/v2/agent/sessions/search` absent→covered、
> `/v2/files/sessions/` partial→covered、`/v2/flags` partial→covered、
> `/v2/queue/status` internal→partial（端点已回计数，无准入队列，`position` 恒 null）。
>
> 第二波（文件目录面）再改判 3 条，计数 `31/44/16/37` → `34/41/16/37`：
> `/v2/files/tree` partial→covered、`/v2/files/folder-contents` partial→covered、
> `/v2/files/results/bulk-delete` partial→covered。三条共用
> `src/app/api/projects/[id]/files/tree/route.ts` 与 `src/app/api/files/bulk-delete/route.ts`，
> 权限逐条走任务级可见性（`resolveProjectFileAccess`），不是「项目可见就能下载所有任务产物」。
>
> 第三波改判 1 条，计数 `34/41/16/37` → `35/40/16/37`：`/v2/public/replays/` partial→covered。
> W5 盘点的基线是 `a3fdecee`，当时 invited 分享确实只落库不校验；其后合入的 #708
> 已把受邀读面做完整（创建/改档都收 `invitedUserIds`，`authorizeReplay` 校验受邀人身份，
> `tests/session-replay-access.test.ts` 有「切换到 invited + 受邀 peer → 200」的断言）。
> 这条是**证据过期**导致的误判，不是新实现。
> 同一波还修掉 `/v2/projects/` 条 `note` 里记的 P0 错配：写入面已贯通显式项目作用域。
>
> 第四波（文件搜索）再改判 1 条，计数 `35/40/16/37` → `36/40/15/37`：
> `/v2/agent/files/uploads/search` absent→covered（`GET /api/files/search`，
> 口径与会话搜索一致：本人可读范围、大小写不敏感子串、空 q 回空数组、`limit<=50`）。
>
> 第五波再改判 2 条，计数 `36/40/15/37` → `38/39/14/37`：
> `/v2/files/folders/download` partial→covered（`GET /api/projects/{id}/files/archive`，
> 目录递归 ZIP，超限报错不截断）、`/v2/users/me/memory` absent→covered
> （`GET/PUT /api/users/me/memory`，非空时真实注入 A1 系统提示，可关闭）。
>
> 第六波再改判 2 条，计数 `38/39/14/37` → `40/39/12/37`：
> `/v2/files/folders/rename` absent→covered（`PATCH /api/files/folder`，有界同步，超界显式拒绝）、
> `/v2/users/me/tos` absent→covered（`GET/POST /api/users/me/tos`，版本化接受记录、幂等）。
>
> 第七波（2026-11-27，`wave/ledgerx-20261127`，基线 `origin/main = c8a6f5db`）改判 1 条，
> 计数 `40/39/12/37` → `40/40/11/37`（合计仍 128）：
> `/v2/files/results/copy-to-uploads/stream` absent→partial——PR #747 已落地同步端点
> `POST /api/files/results/copy-to-uploads`（`src/app/api/files/results/copy-to-uploads/route.ts:37`），
> 上游是 SSE 进度流、我方无流式进度面，按「语义不等价」记 partial，不记 covered。
> 同轮订正 5 处证据过期（不改分类）：`/v2/agent/` 的 share invited 已校验、`/v2/files/` 与
> `/v2/files/folders` 的目录改名 PATCH、`/v2/agent/projects/` 的 conversations 已支持 projectId、
> `/v2/users/me/preferences` 的 `auto_review` 已以 `autoReview` 落库。
> 复核方法与逐条凭据见 `ROUTE-COVERAGE-ANNOTATION-20261127.md` 第四节；防漂移校验脚本为
> `scripts/check-route-coverage.mjs`（只读，未挂 workflow）。当轮实测 `src/app/api/**/route.ts`
> 共 **206** 个（2026-11-25 记的 181 是基线 `a3fdecee` 的数字）。

按域分布：

| 域 | 条数 | covered | partial | absent | internal |
|---|---:|---:|---:|---:|---:|
| 认证与账户 | 22 | 12 | 6 | 0 | 4 |
| 组织与邀请 | 5 | 3 | 2 | 0 | 0 |
| 项目 | 2 | 1 | 1 | 0 | 0 |
| 会话与运行 | 11 | 7 | 4 | 0 | 0 |
| 文件与存储 | 31 | 9 | 17 | 5 | 0 |
| 分享与公开回放 | 3 | 3 | 0 | 0 | 0 |
| 技能与能力 | 6 | 2 | 2 | 2 | 0 |
| 集成与连接器 | 5 | 1 | 3 | 1 | 0 |
| 反馈与通知 | 5 | 2 | 3 | 0 | 0 |
| 管理与运营 | 38 | 0 | 2 | 3 | 33 |
| 计费 | 0 | 0 | 0 | 0 | 0 |

## 三、逐域对照

### 认证与账户（22 条）

| 上游端点前缀 | 次数 | 状态 | 我方对应 | 说明 |
|---|---:|---|---|---|
| `/v2/users/` | 15 | partial | `src/app/api/settings/profile/route.ts GET,PUT` | 只有本人资料；无 /users/{id} 他人资料读取（成员信息走 organizations/[id]/members） |
| `/v2/auth/workos/invitations/` | 6 | internal | — | WorkOS 邀请对象，上游身份供应商内部面 |
| `/v2/users/me/preferences` | 5 | partial | `src/app/api/settings/personalization/route.ts GET,PUT`<br>`src/app/api/settings/profile/route.ts GET,PUT` | 个性化七项与资料已落库；上游 preferences 还含 notifications_enabled/auto_review/swarm_mode_tried 等，未逐项落库（default_org 由 organizations/active 承载） |
| `/v2/users/me` | 4 | covered | `src/app/api/settings/profile/route.ts GET,PUT`<br>`src/app/api/auth/me/route.ts GET` | 本人资料读写（姓名/组织/职位/邮箱/学术主页/ORCID/研究方向） |
| `/v2/users/me/memory` | 4 | covered | `src/app/api/users/me/memory/route.ts GET,PUT` | 用户级记忆：GET/PUT `/api/users/me/memory`（body 收 `memory` 或 `content`），上限 8000 字符（超 413），单用户唯一行；非空时以「用户记忆」段注入 A1 系统提示，`BIOMNI_USER_MEMORY_INJECT=0` 可关闭，读库失败降级为不注入。偏差：上游是否带历史版本 / 工作区维度未确证，我方只存最新一条 |
| `/v2/auth/logout` | 3 | covered | `src/app/api/auth/logout/route.ts POST` | 清 cookie 会话 |
| `/v2/auth/me` | 3 | covered | `src/app/api/auth/me/route.ts GET` | 当前账号 + 组织 + 偏好快照；上游同名字段（workos/cognito 标识除外） |
| `/v2/auth/session` | 3 | covered | `src/app/api/auth/me/route.ts GET` | 无独立 session 刷新端点；cookie 会话态由 /auth/me 呈现 |
| `/v2/auth/workos/authorize` | 3 | internal | — | 上游 WorkOS 托管登录编排，属于上游身份供应商面；我方用手机号/邮箱 + Google OAuth |
| `/v2/auth/workos/invitations` | 3 | internal | — | WorkOS 邀请列表，上游身份供应商内部面 |
| `/v2/users/me/avatar` | 3 | partial | `src/app/api/settings/profile/route.ts GET` | settings/profile 只读返回 User.avatar；无上传/裁剪端点，设置页不能换头像 |
| `/v2/users/me/external-api-keys` | 3 | covered | `src/app/api/settings/api-keys/route.ts GET,POST` | 外部 API key 列表与创建（含 scope、上限、前缀展示） |
| `/v2/api-keys` | 2 | covered | `src/app/api/settings/api-keys/route.ts GET,POST` | 上游旧路径的 API key 集合；我方同名资源在 /api/settings/api-keys |
| `/v2/api-keys/` | 1 | covered | `src/app/api/settings/api-keys/[id]/route.ts DELETE` | 按 id 吊销，与 external-api-keys 同一实现 |
| `/v2/auth/workos/invite` | 1 | internal | — | WorkOS 发邀请，上游身份供应商内部面 |
| `/v2/users/me/email/change-confirm` | 1 | partial | `src/app/api/settings/profile/route.ts PUT` | 无确认阶段（也就没有 token 校验与旧邮箱通知） |
| `/v2/users/me/email/change-request` | 1 | partial | `src/app/api/settings/profile/route.ts PUT` | 改邮箱是即时写入，无验证码/双确认请求阶段 |
| `/v2/users/me/email/eligibility` | 1 | partial | `src/app/api/settings/profile/route.ts PUT` | 邮箱可直接在资料里改，无需预检；无 eligibility/占用检查端点 |
| `/v2/users/me/external-api-keys/` | 1 | covered | `src/app/api/settings/api-keys/[id]/route.ts DELETE` | 按 id 吊销 |
| `/v2/users/me/onboarding-info` | 1 | partial | `src/app/api/settings/profile/route.ts GET,PUT` | 只有组织/职位/研究方向；无 onboarding 完成态、use_case、data_types 字段 |
| `/v2/users/me/personalization` | 1 | covered | `src/app/api/settings/personalization/route.ts GET,PUT` | 代码语言/图片格式/主题/附加要求/复用/自动评审/子任务整对象读写 |
| `/v2/users/me/tos` | 1 | covered | `src/app/api/users/me/tos/route.ts GET,POST` | 服务条款接受记录：GET 回 `{currentVersion,acceptedVersion,acceptedAt,needsAcceptance}`，POST 记录接受（`INSERT ... ON CONFLICT DO NOTHING`，重复接受不增行、不改首次时间）；版本不符 400 `terms_version_mismatch`；只记 userId+version+acceptedAt（不记 IP/UA）；条款页底部有同意入口。未做「未接受就拦截其它 API」 |

### 组织与邀请（5 条）

| 上游端点前缀 | 次数 | 状态 | 我方对应 | 说明 |
|---|---:|---|---|---|
| `/v2/organizations/` | 12 | partial | `src/app/api/organizations/[organizationId]/members/route.ts GET,PATCH`<br>`src/app/api/organizations/[organizationId]/invitations/route.ts GET,POST`<br>`src/app/api/organizations/[organizationId]/invitations/[invitationId]/route.ts DELETE`<br>`src/app/api/organizations/[organizationId]/summary/route.ts GET`<br>`src/app/api/organizations/active/usage/route.ts GET` | 成员/邀请/摘要/用量在；缺组织设置（改名、type/开关、删除）端点 |
| `/v2/organizations` | 3 | covered | `src/app/api/organizations/route.ts GET,POST` | 我所属组织列表 + 建团队（创建者成为 owner） |
| `/v2/users/me/default-org` | 3 | covered | `src/app/api/organizations/active/route.ts GET,POST` | 默认/活动组织选择，cookie 重校验成员资格 |
| `/v2/users/organizations/` | 3 | covered | `src/app/api/organizations/route.ts GET`<br>`src/app/api/organizations/active/route.ts GET`<br>`src/app/api/organizations/[organizationId]/members/route.ts GET` | 只能读本人所属组织成员关系；无按任意 user_id 查询 |
| `/v2/users/invitations` | 1 | partial | `src/app/api/organizations/invitations/lookup/route.ts POST`<br>`src/app/api/organizations/invitations/accept/route.ts POST` | 可凭 token 预览/接受邀请；不能列出「我的全部待接受邀请」 |

### 项目（2 条）

| 上游端点前缀 | 次数 | 状态 | 我方对应 | 说明 |
|---|---:|---|---|---|
| `/v2/projects/` | 97 | partial | `src/app/api/projects/[id]/route.ts GET,PATCH,DELETE`<br>`src/app/api/projects/[id]/members/route.ts GET,PUT`<br>`src/app/api/projects/[id]/members/[userId]/route.ts DELETE`<br>`src/app/api/projects/[id]/workspace-access/route.ts GET,PUT,DELETE`<br>`src/app/api/agent-runs/route.ts GET` | 详情/改名删/成员/工作区可见性齐；缺项目内会话、结果、文件、数据集的命名空间端点。上游 97 次多数是 /projects/{pid}/…；且 ensureProject 固定取最早项目，新建项目 B 后上传/新会话仍落 A，按项目邀请会持续错配（协作面，不只文件面） |
| `/v2/projects` | 15 | covered | `src/app/api/projects/route.ts GET,POST` | 项目列表（同时带默认项目的 files/datasets 供文件页使用）与创建 |

### 会话与运行（11 条）

| 上游端点前缀 | 次数 | 状态 | 我方对应 | 说明 |
|---|---:|---|---|---|
| `/v2/agent/` | 111 | partial | `src/app/api/chat/route.ts GET,POST`<br>`src/app/api/chat/stream/route.ts POST`<br>`src/app/api/conversations/route.ts GET`<br>`src/app/api/conversations/[id]/route.ts GET,PATCH,DELETE`<br>`src/app/api/agent-runs/route.ts GET,POST`<br>`src/app/api/agent-runs/[id]/route.ts GET`<br>`src/app/api/conversations/[id]/chat-access/route.ts PATCH` | 上游 111 次是 /agent/{sid}/… 的聚合（详情、消息流、改名、删除、分享等）；我方拆成 chat / conversations / agent-runs 三个入口，无单会话总入口；会话分享走 /v2/public/replays/ 那三条（invited 已可用，`src/lib/shares/session-replay.ts:74-75`）；任务交接已由 `PATCH /api/conversations/[id]/chat-access` 支持（`src/app/api/conversations/[id]/chat-access/route.ts:18`） |
| `/v2/agent/sessions/create` | 10 | partial | `src/app/api/chat/route.ts POST`<br>`src/app/api/conversations/route.ts GET` | 无独立建会话端点：首条 chat 隐式建线程；不能单独指定名称/项目，标题由首轮生成 |
| `/v2/agent/projects/` | 5 | partial | `src/app/api/agent-runs/route.ts GET`<br>`src/app/api/conversations/route.ts GET`<br>`src/app/api/projects/[id]/route.ts GET` | 仍无「项目内会话 + 运行 + 文件」的一次性聚合端点；但 `GET /api/conversations?projectId=` 与 agent-runs 都支持 `projectId` 过滤（`src/app/api/conversations/route.ts:17-18`），不需要客户端过滤 |
| `/v2/agent/user/sessions/recent` | 5 | covered | `src/app/api/conversations/route.ts GET` | 侧栏任务流即最近会话（含产出的 plan）；与上游 recent 同语义 |
| `/v2/cron-jobs/` | 4 | covered | `src/app/api/scheduled-tasks/route.ts GET,POST`<br>`src/app/api/scheduled-tasks/[id]/route.ts PATCH,DELETE` | 定时任务定义/暂停/删除；执行由 scheduler 负责，与上游 cron-jobs 同语义 |
| `/v2/agent/model-profiles` | 2 | covered | `src/app/api/settings/model-profiles/route.ts GET,POST`<br>`src/app/api/settings/model-profiles/[id]/route.ts PATCH,DELETE` | 模型档案（自定义 baseUrl/model/默认项）的增删改查 |
| `/v2/sessions/` | 2 | covered | `src/app/api/conversations/[id]/notes/route.ts GET,PUT` | 会话笔记 GET/PUT（`Conversation.notes` + `notesUpdatedAt`），body 兼容 `{content}` 与 `{notes}`，空串清空、上限 100k 字符 413。偏差：存 DB，尚未镜像到 `execution_trace/NOTES.md` |
| `/v2/agent/sessions/` | 1 | covered | `src/app/api/chat/route.ts GET`<br>`src/app/api/conversations/[id]/route.ts GET` | 会话详情 = 消息列表 + 线程元数据（title/project/createdAt/skill） |
| `/v2/agent/sessions/search` | 1 | covered | `src/app/api/conversations/search/route.ts GET` | 按 title/content 子串匹配**本人**会话，`take<=20`；跨项目/跨组织的共享检索未开（成员共享面另批） |
| `/v2/agent/user/sessions/status` | 1 | partial | `src/app/api/agent-runs/[id]/route.ts GET`<br>`src/app/api/jobs/[id]/route.ts GET` | 无「我的会话运行状态」聚合端点；运行态按 run/job 单查，前端自行拼装 |
| `/v2/cron-jobs` | 1 | covered | `src/app/api/scheduled-tasks/route.ts GET,POST` | 定时任务集合的列表与创建 |

### 文件与存储（31 条）

| 上游端点前缀 | 次数 | 状态 | 我方对应 | 说明 |
|---|---:|---|---|---|
| `/v2/cloud-storage/` | 12 | partial | `src/app/api/settings/connectors/route.ts GET,POST` | 只有 Google Drive/Dropbox/Box 目录项与 connected 布尔；无云存储实体、OAuth、浏览/拉取（上传走独立 /api/uploads） |
| `/v2/cloud-storage/imports/active` | 12 | absent | — | 无导入任务/活跃导入轮询实体 |
| `/v2/files/results/` | 9 | partial | `src/app/api/projects/route.ts GET`<br>`src/app/api/files/[...path]/route.ts GET`<br>`src/app/api/files/[id]/route.ts DELETE`<br>`src/app/api/files/archive/route.ts POST`<br>`src/app/api/files/[id]/provenance/route.ts GET` | 结果按 ProjectFile 列表 + 下载/删除/ZIP；无 result 实体与 limit/skip 分页，也没有上游的 message_id 级来源锚点 |
| `/v2/files/` | 8 | partial | `src/app/api/projects/route.ts GET`<br>`src/app/api/files/route.ts POST`<br>`src/app/api/files/[...path]/route.ts GET`<br>`src/app/api/files/[id]/route.ts DELETE`<br>`src/app/api/files/[id]/route.ts PATCH`<br>`src/app/api/files/[id]/move/route.ts POST`<br>`src/app/api/files/archive/route.ts POST`<br>`src/app/api/files/folder/route.ts POST,PATCH`<br>`src/app/api/files/bulk-delete/route.ts POST` | 列表/上传/下载/删/移/打包/建目录/改名/批量删除有；仍缺 all、project-uploads，以及文件夹移动流（SSE）。文件夹级下载已由 `GET /api/projects/{id}/files/archive` 覆盖（`src/app/api/projects/[id]/files/archive/route.ts:57`） |
| `/v2/cloud-storage/connections` | 3 | partial | `src/app/api/settings/connectors/route.ts GET,POST`<br>`src/app/api/settings/connectors/[key]/route.ts PATCH,DELETE` | 连接器只有展示/开关状态，无凭证校验与连接测试；上游是云存储连接实体 |
| `/v2/cloud-storage/import` | 3 | absent | — | 无云存储文件导入；数据入口是网页直传/分片 + dataset register-path |
| `/v2/cloud-storage/import-by-link` | 3 | absent | — | 无链接导入（S3/URL 拉取）端点 |
| `/v2/cloud-storage/list-s3-bucket` | 3 | absent | — | 无 S3 bucket 列举；无 AWS 凭证模型 |
| `/v2/files/sessions/` | 3 | covered | `src/app/api/projects/route.ts GET`<br>`src/app/api/files/[...path]/route.ts GET`<br>`src/app/api/files/sessions/[id]/trace/download/route.ts GET` | 会话结果按 `out/{conversationId}/` 前缀过滤；`trace/download` 已按上游语义（单件 `.ipynb` / 多件 `.zip` / 无则 404 `trace_not_available`），文件名取 `Content-Disposition` 兜底 `execution_trace_{sid}.ipynb` |
| `/v2/files/apps/` | 2 | absent | — | 无 app 专属文件命名空间 |
| `/v2/files/folders` | 2 | partial | `src/app/api/files/folder/route.ts POST,PATCH` | 建目录与目录改名有（PATCH 有界同步，受影响行 >500 回 409 且一条不改，`src/app/api/files/folder/route.ts:111`）；仍缺 GET 目录列举与 DELETE 删空目录，目录移动未做（见 `/v2/files/folders/move/stream`） |
| `/v2/files/results/bulk-download` | 2 | partial | `src/app/api/files/archive/route.ts POST` | 同步 ZIP 打包在；无 prepare/stream 两段式与大集合流式 |
| `/v2/agent/files/recent` | 1 | partial | `src/app/api/projects/route.ts GET` | 无 recent 专用端点；/api/projects 的 files 按 createdAt desc 全量返回，前端截取 |
| `/v2/agent/files/uploads/search` | 1 | covered | `src/app/api/files/search/route.ts GET` | 按文件名与相对路径大小写不敏感子串匹配，范围限定自己可读（逐条 `resolveProjectFileAccess`，含 ProjectMember / workspaceAccess 共享），过滤 `execution_trace*.ipynb`；空 q 回空数组，`limit<=50`，扫描上限 5000 行并回 `truncated`；不做内容级检索 |
| `/v2/files/all` | 1 | partial | `src/app/api/projects/route.ts GET` | 只返回 ensureProject 默认项目的文件，不是全部项目的聚合 |
| `/v2/files/bulk-download/stream` | 1 | partial | `src/app/api/files/archive/route.ts POST` | 只有一次性 ZIP 响应，无 SSE/分块进度流 |
| `/v2/files/folder-contents` | 1 | covered | `src/app/api/projects/[id]/files/tree/route.ts GET` | 以 `tree?path=<dir>` 等价列目录（同一聚合逻辑，避免两套实现漂移）；`../` 与绝对路径 400 |
| `/v2/files/folders/download` | 1 | covered | `src/app/api/projects/[id]/files/archive/route.ts GET`<br>`src/app/api/files/archive/route.ts POST` | 目录级 ZIP：`GET /api/projects/{id}/files/archive?path=&depth=`，由 relPath 递归聚合、逐条过 `resolveProjectFileAccess`、过滤 `execution_trace*.ipynb`，zip 内保留相对路径，条目/体积超限直接报错而不静默截断；另有既有的按路径清单打包 `POST /api/files/archive` |
| `/v2/files/folders/move/stream` | 1 | partial | `src/app/api/files/[id]/move/route.ts POST` | 单文件可跨项目移动；文件夹移动与进度流未实现 |
| `/v2/files/folders/rename` | 1 | covered | `src/app/api/files/folder/route.ts PATCH` | 目录重命名：`PATCH /api/files/folder {path,name}`，有界同步（受影响行 > 500 → 409 `folder_rename_requires_stream`，一条都不改），逐条过 `resolveProjectFileAccess` 且要求可写，重名 409、非法名 400、不可读 404；上游是 SSE 流式进度，我方不做流式 |
| `/v2/files/move-to-path` | 1 | covered | `src/app/api/files/[id]/move/route.ts POST` | 按 file id + dest_project_id/folderId 移动（上游按路径）；跨项目时可回退复制+删源 |
| `/v2/files/multipart/abort` | 1 | partial | `src/app/api/uploads/[id]/route.ts GET` | 上传会话只能查状态；无 abort/取消端点（只能等过期） |
| `/v2/files/multipart/part-urls` | 1 | partial | `src/app/api/uploads/init/route.ts POST`<br>`src/app/api/uploads/[id]/parts/[n]/route.ts PUT` | init 给 uploadId/partSize/partCount，分片直接 PUT；无预签名 part URL |
| `/v2/files/project-uploads` | 1 | partial | `src/app/api/projects/route.ts GET`<br>`src/app/api/datasets/route.ts GET` | 上传件在 files、外部数据在 datasets，无统一 project-uploads 列表 |
| `/v2/files/results` | 1 | partial | `src/app/api/projects/route.ts GET` | 结果列表并入 /api/projects 的 files 数组；无独立结果集合端点 |
| `/v2/files/results/bulk-delete` | 1 | covered | `src/app/api/files/bulk-delete/route.ts POST` | 批量删除已补（W8；本表此前漏同步，2026-11-27 订正）：上限 100、整批原子（任一不可写则一条不删）、viewer 403 `project_read_only` |
| `/v2/files/results/bulk-download/prepare` | 1 | partial | `src/app/api/files/archive/route.ts POST` | 无 prepare 阶段（直接同步打包） |
| `/v2/files/results/copy-to-uploads/stream` | 1 | partial | `src/app/api/files/results/copy-to-uploads/route.ts POST` | 已实现同步端点 `POST /api/files/results/copy-to-uploads`（`src/app/api/files/results/copy-to-uploads/route.ts:37`）；上游是 SSE 进度流、我方无流式进度面，故记 partial。把一次 run 的 AgentArtifact 复制进目标项目 `in/`，原件保留；同名同字节 skipped（幂等），同名异字节 `dest_conflict` 进 `failed[]` |
| `/v2/files/tree` | 1 | covered | `src/app/api/projects/[id]/files/tree/route.ts GET` | 目录树已补（W8；本表此前漏同步，2026-11-27 订正）：`?path=` 前缀、逐条任务可见性、`depth<=8` 与单层 500 上限；隐藏产物（`execution_trace*.ipynb`）仍过滤 |
| `/v2/files/upload/batch` | 1 | partial | `src/app/api/files/route.ts POST`<br>`src/app/api/uploads/init/route.ts POST` | 单文件直传 + 分片会话；无 batch 预登记/idempotency_key 多文件信封 |
| `/v2/files/upload/complete` | 1 | covered | `src/app/api/uploads/[id]/complete/route.ts POST` | 分片汇总完成，缺片返回已收清单 |

### 分享与公开回放（3 条）

| 上游端点前缀 | 次数 | 状态 | 我方对应 | 说明 |
|---|---:|---|---|---|
| `/v2/public/replays/` | 8 | covered | `src/app/api/share/[token]/route.ts GET`<br>`src/app/api/share/route.ts GET,POST,PATCH,DELETE`<br>`src/app/api/share/[token]/files/[fileId]/route.ts GET` | public 与 invited 两档都可用：`access ∈ anyone\|invited`，受邀人存 `replayOptionsJson.invitedUserIds`，`authorizeReplay` 要求「受邀人 + 与归属人同 active 组织」，受邀人只能读分享页与被勾选的产物；回放页 src/app/share/[token]/page.tsx |
| `/v2/shared/artifacts/` | 4 | covered | `src/app/api/shared/artifacts/[shareId]/route.ts GET`<br>`src/app/api/shared/artifacts/[shareId]/files/[index]/route.ts GET` | 逐文件分享的匿名读（状态化可见性，不泄露文件名）+ 单文件内容 |
| `/v2/artifact-shares` | 2 | covered | `src/app/api/artifact-shares/route.ts GET,POST`<br>`src/app/api/artifact-shares/[shareId]/route.ts GET,DELETE` | 独立分享实体：发起、按 kind/artifactId 列出、撤销；个人工作区 POST 403 |

### 技能与能力（6 条）

| 上游端点前缀 | 次数 | 状态 | 我方对应 | 说明 |
|---|---:|---|---|---|
| `/v2/know-how/skills/` | 25 | covered | `src/app/api/skills/route.ts GET,POST`<br>`src/app/api/skills/[id]/route.ts GET,PATCH,DELETE`<br>`src/app/api/skills/[id]/duplicate/route.ts POST` | 技能 CRUD + 复制；列表支持 scope/category/q |
| `/v2/capabilities` | 3 | partial | `src/app/api/health/route.ts GET`<br>`src/app/api/skills/route.ts GET`<br>`src/app/api/bioskills/route.ts GET` | 无同名 capability 实体；能力散在运行时开关（/health）、技能目录（/skills）、SOP 索引（/bioskills）三处 |
| `/v2/pipelines/catalog` | 3 | partial | — | 无 /api 端点；目录编译在 src/lib/pipelines/catalog.ts，由 /pipelines 页服务端渲染，外部 API 客户端读不到 |
| `/v2/know-how/all-skills` | 1 | covered | `src/app/api/skills/route.ts GET` | 官方 101 条 + 自建/团队/社区的全量技能目录 |
| `/v2/know-how/imports/folder` | 1 | absent | — | 无目录导入技能；只能手工创建或复制 |
| `/v2/know-how/imports/result-folder` | 1 | absent | — | 无从结果目录导入技能 |

### 集成与连接器（5 条）

| 上游端点前缀 | 次数 | 状态 | 我方对应 | 说明 |
|---|---:|---|---|---|
| `/v2/apps/available` | 3 | partial | — | 无列表端点；两款应用目录静态写在 workbench/apps 页面与 lib/atlas/catalog.ts |
| `/v2/apps/` | 2 | partial | `src/app/api/atlas/[appId]/route.ts GET` | 只有 Atlas 两款（target-atlas/mjff）的只读 config/demo 数据；无 app 实体 CRUD |
| `/v2/integrations/buckets` | 1 | absent | — | integrations 只有第三方 API key（Adaptyv/Boltz/NVIDIA 等），无 bucket 绑定 |
| `/v2/mcp/connections/preflight` | 1 | partial | `src/app/api/settings/connectors/route.ts POST` | 创建自定义 connector 时做 URL 安全校验；无连通性预检端点 |
| `/v2/mcp/servers` | 1 | covered | `src/app/api/settings/connectors/route.ts GET,POST`<br>`src/app/api/settings/connectors/[key]/route.ts PATCH,DELETE` | 2 个内置 MCP（github/linear）+ 自定义 connector；只有启用/连接状态布尔，无 OAuth 握手 |

### 反馈与通知（5 条）

| 上游端点前缀 | 次数 | 状态 | 我方对应 | 说明 |
|---|---:|---|---|---|
| `/v2/feedback/` | 3 | partial | `src/app/api/feedback/route.ts GET,POST` | 本人反馈列表（take/skip）与提交；无 /feedback/{id} 单条详情/更新端点，详情只能从列表条目取 |
| `/v2/feedback` | 1 | covered | `src/app/api/feedback/route.ts GET,POST` | 反馈提交（bug/suggestion/other，标题/正文/联系方式） |
| `/v2/feedback/experience` | 1 | partial | `src/app/api/feedback/route.ts POST` | 单一反馈入口；无 experience 专用类型/评分字段 |
| `/v2/feedback/session/` | 1 | partial | `src/app/api/feedback/route.ts POST` | Feedback 模型无 conversationId/session 快照，反馈无法自动带会话上下文 |
| `/v2/notifications` | 1 | covered | `src/app/api/notifications/route.ts GET`<br>`src/app/api/notifications/[id]/route.ts PATCH` | 站内通知列表 + 单条已读；仅站内记录，不做邮件/短信投递 |

### 管理与运营（38 条）

| 上游端点前缀 | 次数 | 状态 | 我方对应 | 说明 |
|---|---:|---|---|---|
| `/v2/product-analytics/delivery-failures` | 9 | internal | — | 上游产品分析投递失败，属商业面 |
| `/v2/product-analytics/events` | 9 | internal | — | 上游产品分析埋点，属商业面 |
| `/v2/admin/apps/config` | 6 | internal | — | 上游管理后台：app 配置 |
| `/v2/admin/auto-onboarding/config` | 6 | internal | — | 上游管理后台：自动引导 |
| `/v2/admin/capabilities/` | 6 | internal | — | 上游管理后台：能力目录维护 |
| `/v2/admin/gpu-machine-limits/config` | 6 | internal | — | 上游管理后台：GPU 机器限额 |
| `/v2/admin/iteration-limits/config` | 6 | internal | — | 上游管理后台：迭代限额 |
| `/v2/admin/model-overrides/config` | 6 | internal | — | 上游管理后台：模型覆盖 |
| `/v2/admin/team-profiles/config` | 6 | internal | — | 上游管理后台：团队档案 |
| `/v2/admin/capabilities` | 3 | internal | — | 上游管理后台：能力目录集合 |
| `/v2/admin/capabilities/import-defaults` | 3 | internal | — | 上游管理后台：默认能力导入 |
| `/v2/admin/changelogs/` | 3 | internal | — | 上游管理后台：单条更新日志 |
| `/v2/admin/model-routing/override-models` | 3 | internal | — | 上游管理后台：模型路由覆盖 |
| `/v2/admin/changelogs` | 2 | internal | — | 上游管理后台：更新日志集合 |
| `/v2/admin/notifications` | 2 | internal | — | 上游管理后台：通知配置 |
| `/v2/admin/notifications/` | 2 | internal | — | 上游管理后台：通知投递 |
| `/v2/dictation/languages` | 2 | internal | — | 上游语音听写语言目录，非我方产品面 |
| `/v2/admin/changelog-assets/upload-url` | 1 | internal | — | 上游管理后台：日志素材上传签名 |
| `/v2/admin/changelog-imports` | 1 | internal | — | 上游管理后台：日志导入 |
| `/v2/admin/changelog-imports/` | 1 | internal | — | 上游管理后台：日志导入详情 |
| `/v2/agent/tinker-checkpoints/validate` | 1 | internal | — | 上游开发期检查点校验工具，非用户面，我方不该实现 |
| `/v2/analytics/enterprise-signal` | 1 | internal | — | 上游企业信号分析，属商业面 |
| `/v2/analytics/single-tenant-docdb-signal` | 1 | internal | — | 上游单租户 DocDB 信号，属运维面 |
| `/v2/changelogs` | 1 | absent | — | 用户可见的产品更新日志无实现（无路由、无页面）；上方 admin/changelogs 才是内部维护面 |
| `/v2/changelogs/` | 1 | absent | — | 无单条更新日志详情端点/页面 |
| `/v2/changelogs/latest` | 1 | absent | — | 无最新更新日志端点/未读标记 |
| `/v2/dictation/sessions` | 1 | internal | — | 上游语音听写会话，非我方产品面 |
| `/v2/flags` | 1 | covered | `src/app/api/flags/route.ts GET` | 回显 `BIOMNI_FEATURE_FLAGS` 的实际取值与判定谓词；`enable_team_sharing` 不是第二权限源，真正挡分享的是 `org.type === "personal"` |
| `/v2/kyc/inquiries` | 1 | internal | — | 上游 KYC 问询，属商业面 |
| `/v2/kyc/status` | 1 | internal | — | 上游 KYC 状态，属商业面 |
| `/v2/license/lease` | 1 | internal | — | 上游许可证租约，属商业/合规面 |
| `/v2/license/refresh` | 1 | internal | — | 上游许可证刷新，属商业/合规面 |
| `/v2/license/status` | 1 | internal | — | 上游许可证状态，属商业/合规面 |
| `/v2/public-platform-notice` | 1 | internal | — | 上游平台公告（运维广播），我方不该按 API 实现 |
| `/v2/queue/` | 1 | internal | — | 上游内部队列操作 |
| `/v2/queue/status` | 1 | partial | `src/app/api/queue/status/route.ts GET` | 端点已回本人 `running`/`queued` 计数；我方没有准入队列，`position` 恒 `null`，不编造排队位次 |
| `/v2/redoc` | 1 | internal | — | 上游 API 文档页（Redoc），非产品端点 |
| `/v2/surveys/product-nps` | 1 | internal | — | 上游 NPS 问卷，属商业面 |

### 计费（0 条）

上游 128 条前缀中没有计费面。我方计费是自建面（`/api/wallet`、`/api/payments`、`/api/invoices`、`/api/pro/subscription`），不属于「上游端点 → 我方对应」，不计入覆盖分类。

## 四、自检

脚本（`E:/tmp/w5-check-final2.js`，不提交），断言：① JSON 条目数 == evidence 条数 == 128 且 path 一一对应；② 不存在 `covered` 且 `ours:[]`；③ 不存在 `absent` 且 `ours` 非空；④ `ours` 指向的每个 `.ts` 都存在且文件内确实导出了所标方法。输出：

```text
evidence endpoints : 128
coverage entries   : 128
covered=40 partial=39 absent=12 internal=37 (sum=128)
invariant violations: 0 duplicate paths: 0
partial with empty ours: 2 (/v2/apps/available, /v2/pipelines/catalog)
ours entries verified: 131 problems: none
① entries == 128 + path match      : PASS
② no covered with ours:[]          : PASS
③ no absent with ours non-empty    : PASS
④ every ours file+method exists    : PASS
```

> 以上是 2026-11-25 当轮（131 条 ours）的输出，保留原文备查。2026-11-27 第七波复核后为
> `covered=40 partial=40 absent=11 internal=37`、133 条 ours；当前以
> `node scripts/check-route-coverage.mjs` 为准（退出码 0/1）。

## 五、下一波建议（按用户可见性排序，最多 8 条）

| # | 上游端点 | 我方缺口 | 预估改动面 | 依赖 |
|---:|---|---|---|---|
| 1 | ~~`/v2/sessions/{sid}/notes`（GET/PUT）~~ | **已补**（2026-11-25）：`Conversation.notes` + `/api/conversations/[id]/notes` + 任务页笔记面板 | — | 剩余：镜像到 `execution_trace/NOTES.md`，依赖 A1 workdir 生命周期 |
| 2 | `/v2/projects/{pid}/sessions` 及项目内结果/文件命名空间 | **写入侧已补**（2026-11-25，W6）：上传/新会话/数据集/作业都接受显式 `projectId`，未给才落最早项目，不可写一律 404/403 而不静默改投；项目内文件树已补。仍缺「项目内会话列表」与「项目内结果集」两个读端点 | 后端：会话按 projectId 过滤的等价端点 | 无（写侧错配已消除，剩下的是命名空间形状） |
| 3 | ~~`/v2/agent/sessions/search`~~、~~`/v2/agent/files/uploads/search`~~ | **两条都已补**（2026-11-25）：会话检索（本人范围）+ 文件检索（`GET /api/files/search`，按名字/路径、逐条过 `resolveProjectFileAccess`） | — | 剩余：内容级/向量检索（当前明确不做） |
| 4 | ~~`/v2/files/tree`~~、~~`/v2/files/folder-contents`~~、~~`folders/download`~~、~~`bulk-delete`~~、~~`folders/rename`~~、`folders/move/stream` | 目录域只剩「目录移动」未补：树、列举、递归 ZIP、批量删除、文件重命名、**目录重命名（有界同步，>500 行显式拒绝）** 都已落地；移动仍缺（上游 SSE 流式，我方拒绝 `folder_move_requires_stream`） | 后端：一个流式端点（进度通道 + 可中断搬移） | 无 |
| 5 | `/v2/cloud-storage/*`（import、import-by-link、list-s3-bucket、imports/active） | 只有三个云盘连接器的展示开关，无 OAuth/凭证/拉取/导入任务 | 后端：连接实体 + 导入任务表 + 轮询端点；集成：OAuth/STS | 外部云厂商凭证与网络出口；合规评审 |
| 6 | ~~`/v2/agent/sessions/{sid}/share` 的 invited 模式~~ | **已具备**（合入 #708 后）：创建/改档都收 `invitedUserIds`，`authorizeReplay` 校验受邀人且要求同 active 组织；本条原为证据过期误判 | — | 剩余：邀请名单的邮箱维度（当前只能从同组织成员里选） |
| 7 | `/v2/changelogs`、`/v2/changelogs/latest`、`/v2/changelogs/` | 用户可见更新日志完全缺失（只有上游 admin 后台的日志维护面） | 后端：只读 changelog 表 + 3 路由；前端：What's new 抽屉 | 内容运营流程（谁写、何时发） |
| 8 | `/v2/users/me/email/*`、~~`/v2/users/me/tos`~~、`/v2/users/me/onboarding-info` | **ToS 已补**（版本化接受记录 + 幂等）；邮箱仍是即时改写无验证；onboarding 无完成态 | 后端：邮箱验证码/双确认、onboarding 字段；前端：引导页 | 邮件服务（当前无）与法务文案 |

## 六、附注

- 本轮是只读盘点：除新增本文件与 `route-coverage.json` 外，未改 `src/`、`prisma/`、`tests/`。
- `/v2/sessions/`（会话笔记）在基线 `a3fdecee` 上为 `absent`；2026-11-25 合并后已改判 `covered`，JSON 与逐域表同步。
- `/v2/agent/` 的 111 次与 `/v2/projects/` 的 97 次合计占 128 条观测的绝大部分计数，但它们是前缀聚合；判断覆盖时看的是端点族，不是次数。
- `ours` 中的方法来自静态 `grep export async function`，未运行构建或测试（本批禁止）。
