# 128 接口族逐项标注（2026-11-27）

- 基线：`origin/main = 17806d66`（工作树 `E:/Temp/bioagent-ledger`，分支 `wave/ledger-20261127`，只读盘点，未改 `src/`）
- 输入：`docs/biomni-parity/route-coverage.json`（128 族，`covered 40 / partial 39 / absent 12 / internal 37`）
- 对照：`docs/biomni-parity/ROUTE-COVERAGE-20261125.md`、`src/app/api/**/route.ts` 实际导出方法
- 路由全集来源：`find src/app/api -name route.ts | wc -l` → **204 个 route 文件**（本轮实测；20261125 报告记的 181 是基线 `a3fdecee` 的数字，两个数字差 23，**未逐文件核对差集是新增还是改名**）+ 每文件 `export async function GET|POST|PUT|PATCH|DELETE`

本文只做**标注**，不改 `route-coverage.json`、不改代码。每条结论都带可核对位置（`file:line`）或可复跑命令。
按仓库禁忌，本文不报任何单一百分比，只报四类计数。

> **并行 PR 交叉**：本波另有两条线正在落地
> `PATCH /api/conversations/[id]/chat-access` 与 `POST /api/files/results/copy-to-uploads`。
> 截至本轮读取（`find src/app/api` 输出），`src/app/api/conversations/[id]/` 下只有
> `child-tree / fork / notes / project-sharing / route.ts / swarm`，`src/app/api/files/` 下无 `results/` 目录，
> 即两项**尚未出现在本工作树**。因此 `/v2/agent/` 与 `/v2/files/results/copy-to-uploads/stream` 的现状
> 在本文件里记为「该两项正由并行 PR 落地」，本轮不做最终判定。

---

## 一、39 个 partial：逐条写明缺哪个动作

口径：`缺` 一律写成「缺哪个 HTTP 方法 + 哪个路径/字段 + 缺的行为」。`依据` 指向我方现有实现里
「到此为止」的那一行，或指向「该路径不存在」的路由清单事实。

| # | 端点族 | 次数 | 缺的具体动作 | 依据 |
|---:|---|---:|---|---|
| 1 | `/v2/agent/` | 111 | 缺**单会话总入口**：上游 `/agent/{sid}/…` 把「详情 + 消息流 + 运行 + 文件 + 分享状态」聚在一个命名空间；我方拆成 `GET /api/conversations/{id}`、`GET /api/chat?conversationId=`、`GET /api/agent-runs?…`、`GET /api/projects?conversationId=` 四处，没有一次取齐的端点。分享走 `POST/PATCH /api/share`（会话级），不在会话详情里回 `share` 字段 | `src/app/api/conversations/[id]/route.ts:60`（GET 只回会话本体）；`src/app/api/chat/route.ts:26-35`（消息流另走 `?conversationId=`）；`src/app/api/share/route.ts`（GET/POST/PATCH/DELETE 独立）。**该条部分动作正由并行 PR 的 `chat-access` 补** |
| 2 | `/v2/projects/` | 97 | 缺项目命名空间下的三类集合端点：`GET /api/projects/{id}/conversations`、`GET /api/projects/{id}/results`、`GET /api/projects/{id}/datasets`。现有项目子路由只有 files/tree、files/archive、members、workspace-access | `find src/app/api/projects -name route.ts` 只有 7 个文件（见上）；`src/app/api/projects/[id]/route.ts` 是 PATCH/DELETE/GET 单项目本体 |
| 3 | `/v2/users/` | 15 | 缺 `GET /api/users/{id}`：不能读他人资料；成员信息只能走 `GET /api/organizations/{organizationId}/members` | `find src/app/api/users -name route.ts` 只有 `me/memory`、`me/tos`；`src/app/api/settings/profile/route.ts:13` 只读本人 |
| 4 | `/v2/cloud-storage/` | 12 | 缺云存储**实体**与三类动作：`POST /api/cloud-storage/connections`（发起 OAuth）、`GET /api/cloud-storage/{id}/browse`（列目录）、`POST /api/cloud-storage/import`（拉取）。我方只有连接器开关状态，无凭证、无 OAuth、无浏览 | `src/app/api/settings/connectors/route.ts:13,23`（只有 GET/POST 状态）；`src/lib/settings/connectors.ts:30`（`cloudStores` 仅 `{key,name,connected}`） |
| 5 | `/v2/organizations/` | 12 | 缺组织设置写面：`PATCH /api/organizations/{id}`（改名、type、开关）与 `DELETE /api/organizations/{id}`；也缺 `GET /api/organizations/{id}` 组织详情 | `find src/app/api/organizations -name route.ts` 只有 `route.ts`(GET,POST)、`[organizationId]/{members,invitations,summary}`、`active{,/usage}`、`invitations/{lookup,accept}`；无 `[organizationId]/route.ts` |
| 6 | `/v2/agent/sessions/create` | 10 | 缺 `POST /api/conversations`：不能显式建空会话并指定 `title`/`projectId`；首条 `POST /api/chat` 隐式建线程，标题由首轮生成 | `src/app/api/conversations/route.ts:14`（只有 GET）；`src/app/api/chat/route.ts` POST 为唯一建线程路径 |
| 7 | `/v2/files/results/` | 9 | 缺三样：`limit`/`skip` 分页参数、独立 result 实体（`GET /api/files/results?conversationId=&limit=&skip=`）、`message_id` 级来源锚点字段 | `src/app/api/projects/route.ts:48`（files 全量 `orderBy createdAt desc`，无分页）；`src/app/api/files/[id]/provenance/route.ts` 只给单文件溯源 |
| 8 | `/v2/files/` | 8 | 缺 `GET /api/files/all`（全项目聚合）、`GET /api/files/project-uploads`、文件夹级下载流、文件夹移动流（SSE）。现有的是单文件/批量删除/整包 ZIP | `find src/app/api/files -name route.ts` 无 `all`、`project-uploads`、`results` 目录；`src/app/api/files/[id]/move/route.ts:20` 注释明确「文件夹暂不支持」 |
| 9 | `/v2/agent/projects/` | 5 | **原 note 已过期**：`GET /api/conversations?projectId=` 现在已支持按项目过滤，不需要客户端过滤。仍缺的是「项目内会话 + 运行 + 文件」的一次性清单端点 | `src/app/api/conversations/route.ts:17-18`（读 `projectId` 并下传 `listWorkbenchTasksForViewer`）；`route-coverage.json` 该条 note 写「conversations 不支持」与代码不符，属证据过期 |
| 10 | `/v2/users/me/preferences` | 5 | 缺字段：`notifications_enabled`、`swarm_mode_tried`（`auto_review` 已以 `autoReview` 落库）。上游 preferences 是开放字典，我方是白名单 7 键，未知键直接 400 | `src/lib/settings/personalization.ts:20-30`（7 个字段）、`:115-116`（`unknown_keys` 拒绝）；`src/app/api/settings/personalization/route.ts` GET/PUT |
| 11 | `/v2/apps/available` | 3 | 缺 `GET /api/apps/available`：可用应用清单只在构建期静态存在，外部 API 客户端读不到 | 无对应路由（`find src/app/api -name route.ts` 无 `apps/available`）；目录写死在 `src/lib/atlas/catalog.ts` 与 `src/app/workbench/apps/[appId]/page.tsx` |
| 12 | `/v2/capabilities` | 3 | 缺 capability 实体与 `GET /api/capabilities` 清单；能力散在三个不同端点，字段不可合并 | `src/app/api/health/route.ts:33`（运行时开关）、`src/app/api/skills/route.ts`、`src/app/api/bioskills/route.ts:14` |
| 13 | `/v2/cloud-storage/connections` | 3 | 缺**凭证校验/连接测试**：`POST /api/cloud-storage/connections/{id}/test`。`PATCH /api/settings/connectors/{key}` 只改 `enabled/connected/accountLabel` 三个布尔/字符串，不验证远端可达 | `src/app/api/settings/connectors/[key]/route.ts` PATCH/DELETE；`src/lib/settings/connectors.ts:36`（`STATE_KEYS = ["enabled","connected","accountLabel"]`） |
| 14 | `/v2/feedback/` | 3 | 缺单条读写：`GET /api/feedback/{id}` 与 `PATCH /api/feedback/{id}`；详情只能从列表条目里取 | `src/app/api/feedback/route.ts:7,23`（只有列表 GET 与提交 POST） |
| 15 | `/v2/pipelines/catalog` | 3 | 缺 `GET /api/pipelines/catalog`：目录在服务端编译期生成，只由 `/pipelines` 页 SSR 使用，外部/移动端拿不到 | 无对应路由；`src/lib/pipelines/catalog.ts` 被 `src/app/pipelines/page.tsx` 直接 import |
| 16 | `/v2/users/me/avatar` | 3 | 缺上传/裁剪：`POST /api/settings/profile/avatar`（或 PUT `avatar` 字段）。现状 `avatar` 只读，`PROFILE_KEYS` 白名单里没有 `avatar`，提交会被忽略 | `src/lib/settings/profile.ts:20-30`（`PROFILE_KEYS` 无 `avatar`）、`:81,97`（只 select/返回）；`src/app/api/settings/profile/route.ts:13` GET |
| 17 | `/v2/apps/` | 2 | 缺 app 实体 CRUD（`POST/PATCH/DELETE /api/apps/{id}`）；只有两款 Atlas 应用的只读 config | `src/app/api/atlas/[appId]/route.ts:9`（唯一 GET）；无 `src/app/api/apps/` 目录 |
| 18 | `/v2/files/folders` | 2 | 缺 `GET /api/files/folders`（目录列举）与 `DELETE /api/files/folders`（删空目录）；现有 POST 建目录、PATCH 改名 | `src/app/api/files/folder/route.ts:35`（POST）、`:111`（PATCH）；无 GET/DELETE 导出 |
| 19 | `/v2/files/results/bulk-download` | 2 | 缺 prepare → stream 两段式协议：无法先拿任务号再拉流；大集合无进度。现为同步一次性 ZIP | `src/app/api/files/archive/route.ts:33,42-47`（`buildFilesArchive` 后整包 `Content-Length` 返回） |
| 20 | `/v2/agent/files/recent` | 1 | 缺 `GET /api/files/recent?limit=`：最近文件靠客户端对全量列表切片 | `src/app/api/projects/route.ts:48`（全量 `createdAt desc`，无 `limit` 参数） |
| 21 | `/v2/agent/user/sessions/status` | 1 | 缺「我的全部会话运行态」聚合端点（一次返回若干 conversation 的 running/queued）；现只能逐 run/job 查 | `src/app/api/agent-runs/[id]/route.ts:8`、`src/app/api/jobs/[id]/route.ts:16`（都是单条 GET） |
| 22 | `/v2/feedback/experience` | 1 | 缺 experience 专用反馈类型与评分字段（`rating`/`experience`）；只有通用 `category` | `src/app/api/feedback/route.ts:23` 单一入口；`prisma/schema.prisma:1054` `category @default("bug")`（`bug|suggestion|other`），无 rating |
| 23 | `/v2/feedback/session/` | 1 | 缺会话上下文绑定字段：`Feedback` 无 `conversationId`、无 session 快照，反馈无法自动带会话 | `prisma/schema.prisma:1049-1072`（Feedback 字段仅 id/userId/category/title/content/contact/status/adminNote/handledBy*） |
| 24 | `/v2/files/all` | 1 | 缺跨项目聚合：`GET /api/projects` 只回 `ensureProject(userId)` 的默认项目或显式 `?projectId=` 的单个项目 | `src/app/api/projects/route.ts:29`（`ensureProject`）、`:32-34`（`project = selected ?? defaultProject`） |
| 25 | `/v2/files/bulk-download/stream` | 1 | 缺 SSE/分块进度：ZIP 一次性构造完才响应，无 `text/event-stream` | `src/app/api/files/archive/route.ts:42-47`（构建完一次性 `Response`） |
| 26 | `/v2/files/folders/move/stream` | 1 | 缺**文件夹**移动（含进度流）；单文件可跨项目移动 | `src/app/api/files/[id]/move/route.ts:20` 注释「文件夹暂不支持（上游走 SSE 进度流）」 |
| 27 | `/v2/files/multipart/abort` | 1 | 缺 `DELETE /api/uploads/{id}`（主动取消上传会话）；现在只能等 `expiresAt` 过期 | `src/app/api/uploads/[id]/route.ts:16`（唯一 GET，返回 received/missing）；无 DELETE 导出 |
| 28 | `/v2/files/multipart/part-urls` | 1 | 缺预签名分片 URL：客户端拿不到 `PATCH` 用的带签名 URL，只能直连我方 `PUT /api/uploads/{id}/parts/{n}` | `src/app/api/uploads/init/route.ts:41-46`（只回 `uploadId/partSize/partCount`，无 URL）；`src/app/api/uploads/[id]/parts/[n]/route.ts` PUT |
| 29 | `/v2/files/project-uploads` | 1 | 缺统一「项目上传件」集合：上传件在 `files`、外部数据在 `datasets`，没有合并列表端点 | `src/app/api/projects/route.ts:48,54`（`files` 与 `datasets` 两个数组分开返回）；`src/app/api/datasets/route.ts:12` |
| 30 | `/v2/files/results` | 1 | 缺独立结果集合端点 `GET /api/files/results`；结果并入 `/api/projects` 的 `files` 数组 | `src/app/api/projects/route.ts:64-66`（`files: files.filter(...)`） |
| 31 | `/v2/files/results/bulk-download/prepare` | 1 | 缺 prepare 阶段（生成下载任务、回 token/预计大小） | `src/app/api/files/archive/route.ts:33` 直接同步打包，无 prepare |
| 32 | `/v2/files/upload/batch` | 1 | 缺批量信封：无 `POST /api/files/upload/batch`、无 `idempotency_key`、无多文件预登记；只有单文件 POST 与分片会话 | `src/app/api/files/route.ts:10`（单文件 POST）；`src/app/api/uploads/init/route.ts`（单文件分片） |
| 33 | `/v2/mcp/connections/preflight` | 1 | 缺连通性预检：`POST /api/mcp/connections/preflight`（返回可达/鉴权结果）。建自定义 connector 时只做 URL 安全校验 | `src/app/api/settings/connectors/route.ts:23`（POST 只 `createCustomConnector`）；`src/lib/settings/connectors.ts:116` |
| 34 | `/v2/queue/status` | 1 | 缺**准入队列**本体，因此 `position` 恒 `null`（不是 bug，是口径差异）：没有全局 FIFO，无法给可比较位次 | `src/app/api/queue/status/route.ts:18`（GET）、`:33`（`position: null`）、`:14` 注释说明 |
| 35 | `/v2/users/invitations` | 1 | 缺 `GET /api/users/invitations`：不能列出「我全部待接受邀请」，只能凭 token 预览/接受单条 | `src/app/api/organizations/invitations/lookup/route.ts`（POST 按 token）、`.../accept/route.ts`（POST） |
| 36 | `/v2/users/me/email/change-confirm` | 1 | 缺确认阶段：无 `POST /api/users/me/email/change-confirm`、无 token 校验、无旧邮箱通知 | `src/lib/settings/profile.ts:120,130`（改邮箱即时写入 `data: {..., email}`） |
| 37 | `/v2/users/me/email/change-request` | 1 | 缺请求阶段与验证码：改邮箱一步落库，没有「请求 → 验证码 → 确认」状态机 | 同上 `src/lib/settings/profile.ts:120-130` |
| 38 | `/v2/users/me/email/eligibility` | 1 | 缺 `GET /api/users/me/email/eligibility`（邮箱可用性/域名策略预检）；现在直接 PUT，冲突时靠唯一约束报错 | `src/lib/settings/profile.ts:122`（只有格式校验） |
| 39 | `/v2/users/me/onboarding-info` | 1 | 缺 onboarding 字段：无完成态、`use_case`、`data_types`；`SettingsProfile` 只有组织/职位/研究方向等 11 项 | `src/lib/settings/profile.ts:5-18`（类型定义无 onboarding 字段） |

---

## 二、12 个 absent：逐条绑定用户入口

口径：`应接入口` 指**产品上用户实际会点到的组件或页面**；若判断不该做，写明理由。

| # | 端点族 | 次数 | 应接的用户入口 | 判断与依据 |
|---:|---|---:|---|---|
| 1 | `/v2/cloud-storage/imports/active` | 12 | 文件页「云存储导入」进度条 → `src/app/files/page.tsx`，文案在 `src/components/workbench/biomni/settings-panels.tsx:706-707`（「已连接的云存储 … 直接导入文件，不用先下载到本地」） | **该做**：设置面板已经向用户承诺「直接导入」，但后端只有开关状态（`src/lib/settings/connectors.ts:30`），无导入任务实体 → 文案与能力不一致，属**可见行为缺口** |
| 2 | `/v2/cloud-storage/import` | 3 | 同上（`src/app/files/page.tsx` 的导入按钮）+ 连接器面板 | **该做**，与 #1 同一能力面；缺 `POST` 拉取入口 |
| 3 | `/v2/cloud-storage/import-by-link` | 3 | 文件页「从链接导入」→ `src/app/files/page.tsx` | **可做低优先**：现有 `POST /api/datasets` 支持 register-path（`src/app/api/datasets/route.ts:36`），但没有 URL/S3 拉取；若产品不做链接导入，应删掉该入口文案 |
| 4 | `/v2/cloud-storage/list-s3-bucket` | 3 | 无入口（设置页无 S3 绑定区块） | **不该做（待产品确认）**：无 AWS 凭证模型、无 bucket 表（`prisma/schema.prisma` 无 bucket 模型）；只有企业客户自带 S3 才有意义，属商业版能力，当前不接 |
| 5 | `/v2/files/apps/` | 2 | 应用详情页产物区 → `src/app/workbench/apps/[appId]/page.tsx` | **可延后**：Atlas 应用只读（`src/app/api/atlas/[appId]/route.ts:9`），没有「应用专属文件」概念；若应用开始产文件，再接项目 files 的 app 子命名空间 |
| 6 | `/v2/changelogs` | 1 | 「更新日志」弹层 → `src/components/workbench/biomni/WhatsNewView.tsx:13`（`SLIDES` 静态数组）+ `src/components/workbench/biomni/overlays.tsx:923` 挂载 | **部分该做**：可见入口已有（What's New），但内容是**硬编码**，无 API、无未读标记；若要保持内容可运营，应接 `/api/changelogs`，否则应明确「静态发布」口径 |
| 7 | `/v2/changelogs/` | 1 | 同上，单条详情 | **可延后**：静态 slides 无详情页需求；接 API 后再补 |
| 8 | `/v2/changelogs/latest` | 1 | 侧栏「新」红点（现无） | **可延后**：需要已读游标，属运营向 |
| 9 | `/v2/files/results/copy-to-uploads/stream` | 1 | 任务结果卡「复制到上传区」→ 结果 dock / 文件页 | **正由并行 PR 落地**：`POST /api/files/results/copy-to-uploads` 本工作树尚未出现（`src/app/api/files/` 下无 `results/`）；本条不做最终判定 |
| 10 | `/v2/integrations/buckets` | 1 | 设置 → 外部集成 → `src/components/workbench/biomni/settings-panels.tsx:960`（`/settings/integrations`） | **不该做（当前）**：我方集成只有第三方 API key（Adaptyv/Boltz/NVIDIA 等），无对象存储 bucket 绑定；本机无对象存储账号模型（`prisma/schema.prisma` 无 bucket） |
| 11 | `/v2/know-how/imports/folder` | 1 | 技能页「从文件夹导入」→ `src/app/skills/page.tsx`（现只有新建/复制/编辑入口） | **可做低优先**：技能只能手工建或复制（`src/app/api/skills/route.ts:POST`、`src/app/api/skills/[id]/duplicate/route.ts`）；目录导入是效率功能，不是能力缺口 |
| 12 | `/v2/know-how/imports/result-folder` | 1 | 任务结果 → 「存为技能」入口（现无） | **可延后**：需要「结果 → 技能正文」的转换约定；先有 #11 的目录导入再谈结果导入 |

---

## 三、37 个 internal：逐条判断是否影响可见行为

`internal` 的定义来自 `ROUTE-COVERAGE-20261125.md:19-21`：上游自己的运维/商业面。
判断标准：**终端用户（不是上游运维/商务）能否看见差异**。

### 3.1 上游管理后台（17 条）——不影响终端可见行为

| # | 端点族 | 是否影响可见行为 | 依据 |
|---:|---|---|---|
| 1 | `/v2/admin/apps/config` | 不影响。上游控制台上游应用上下架；我方应用目录是构建期静态（`src/lib/atlas/catalog.ts`），改配置要发版，用户看到的是发版结果而非配置 API | 无对应路由；我方后台是 `/api/ops/*`（`src/app/api/ops/` 目录） |
| 2 | `/v2/admin/auto-onboarding/config` | 不影响。上游自动开通策略是其商业流程；我方注册即用（`src/app/api/auth/register/route.ts`） | 同上 |
| 3 | `/v2/admin/capabilities/` | 不影响。能力开关我方落在 `PlatformConfig`（`prisma/schema.prisma:12`）与 `GET /api/health`（`src/app/api/health/route.ts:33`），无 per-capability CRUD | `prisma/schema.prisma:12` |
| 4 | `/v2/admin/gpu-machine-limits/config` | 不影响。GPU 限额是上游算力调度内部参数；我方作业额度走 `Job`/`AgentRun` 计费（`prisma/schema.prisma:660,711`） | `src/lib/agent/...` 无 GPU 限额表 |
| 5 | `/v2/admin/iteration-limits/config` | 不影响终端用户。迭代上限对我方是运行时参数，读写面是 `GET/PUT /api/ops/biomni/config`（`src/app/api/ops/biomni/config/route.ts`）或环境变量；**未逐键取证**它落在 `PlatformConfig` 的哪个 namespace（`prisma/schema.prisma:12-21` 是键值表） | `src/app/api/ops/biomni/config/route.ts`；未取证具体键名 |
| 6 | `/v2/admin/model-overrides/config` | 不影响终端用户。我方模型配置在 `src/app/api/ops/biomni/config/route.ts`（GET/PUT）与 `settings/model-profiles` | `src/app/api/ops/biomni/config/route.ts` |
| 7 | `/v2/admin/team-profiles/config` | 不影响。团队资料编辑在 `PATCH /api/organizations/{id}/members`（`src/app/api/organizations/[organizationId]/members/route.ts` PATCH） | 该文件 PATCH 导出 |
| 8 | `/v2/admin/capabilities` | 不影响。同上 #3 | — |
| 9 | `/v2/admin/capabilities/import-defaults` | 不影响。上游把默认能力包导入自家 DB；我方能力是代码内注册表（`services/biomni-worker/offline_tools.py:703` `list_offline_tools`） | `services/biomni-worker/offline_tools.py:703` |
| 10 | `/v2/admin/changelogs` | 不影响。我方后台变更日志复用 `PlatformConfigChange`（`prisma/schema.prisma:24`），入口 `/admin/changelogs`（`src/lib/admin/navigation.ts:305-312`） | `src/lib/admin/navigation.ts:305` |
| 11 | `/v2/admin/changelogs/` | 不影响。同上，单条由后台列表展开，无独立 API | — |
| 12 | `/v2/admin/model-routing/override-models` | 不影响。模型路由覆盖在 `src/app/api/ops/biomni/config/route.ts` | 该文件 |
| 13 | `/v2/admin/notifications` | 不影响终端用户；但**运营可见**：我方通知模板在 `GET/POST /api/ops/biomni/notification-templates`（`src/app/api/ops/biomni/notification-templates/route.ts:11,22`），投递记录在 `.../notification-deliveries` | 该文件 |
| 14 | `/v2/admin/notifications/` | 同上单条模板/投递详情 | — |
| 15 | `/v2/admin/changelog-assets/upload-url` | 不影响。上游给更新日志配图签发上传 URL；我方无「更新日志富媒体」概念（`WhatsNewView` 用 `/images/whats-new/*.png` 静态资源） | `src/components/workbench/biomni/WhatsNewView.tsx:16` |
| 16 | `/v2/admin/changelog-imports` | 不影响。批量导入更新日志是上游运营工具 | — |
| 17 | `/v2/admin/changelog-imports/` | 同上 | — |

（3.1 共 17 条：`/v2/admin/*` 全部；其中 `changelogs`/`changelogs/`、`notifications`/`notifications/`、`changelog-imports`/`changelog-imports/` 各是成对的集合行与单条行。）

### 3.2 身份供应商（WorkOS，4 条）——不影响我方可见行为

| # | 端点族 | 是否影响可见行为 | 依据 |
|---:|---|---|---|
| 18 | `/v2/auth/workos/authorize` | 不影响。上游托管登录编排；我方是手机号/邮箱 + Google OAuth，登录页 `src/app/login/page.tsx`、`login/phone`、`login/password` | `src/app/api/auth/login/route.ts`、`src/app/api/auth/google/start/route.ts` |
| 19 | `/v2/auth/workos/invitations` | 不影响。邀请的**用户可见面**我方已有：`GET/POST /api/organizations/{id}/invitations` + 接受页 | `src/app/api/organizations/[organizationId]/invitations/route.ts` |
| 20 | `/v2/auth/workos/invitations/` | 同上，单条邀请 | 同上 |
| 21 | `/v2/auth/workos/invite` | 不影响。发邀请走我方 `POST /api/organizations/{id}/invitations` | 同上 |

### 3.3 语音听写（2 条）——**影响可见行为**

| # | 端点族 | 是否影响可见行为 | 依据 |
|---:|---|---|---|
| 22 | `/v2/dictation/languages` | **影响**：我方输入框没有语音输入入口（无麦克风、无 `MediaRecorder`/`getUserMedia`），上游用户能看到的听写按钮我方没有。属**能力缺失**而非端点缺失 | `grep -rni "microphone\|麦克风\|录音\|MediaRecorder\|getUserMedia" src/components` 无命中；`src/components/workbench/biomni/Composer*` 无录音控件 |
| 23 | `/v2/dictation/sessions` | **影响**：同上，无听写会话，无法转写 | 同上 |

### 3.4 商业合规（license / kyc，5 条）——不影响可见行为

| # | 端点族 | 是否影响可见行为 | 依据 |
|---:|---|---|---|
| 24 | `/v2/license/lease` | 不影响。上游给私有化部署签 license；我方是 SaaS，计费走钱包/订单（`prisma/schema.prisma:359` `UserWallet`、`:390` `PaymentOrder`） | `prisma/schema.prisma:359,390`；无 license 表 |
| 25 | `/v2/license/refresh` | 不影响。同上 | 同上 |
| 26 | `/v2/license/status` | 不影响。同上；我方无「授权到期」用户可见提示 | 同上 |
| 27 | `/v2/kyc/inquiries` | 不影响。KYC 是上游企业采购合规流程；我方对公走 `InvoiceRequest`（`prisma/schema.prisma:422`） | `prisma/schema.prisma:422`；`grep -rli kyc src/` 无命中 |
| 28 | `/v2/kyc/status` | 不影响。同上 | 同上 |

### 3.5 产品分析与内部信号（5 条）——不影响，但需说明

| # | 端点族 | 是否影响可见行为 | 依据 |
|---:|---|---|---|
| 29 | `/v2/product-analytics/events` | 不影响用户**功能**，只影响上游看板。我方无产品分析事件上报端点；运营口径走 `GET /api/ops/biomni/token-usage` 等自建只读接口 | `src/app/api/ops/biomni/token-usage/route.ts`；`grep -rn "product-analytics" src/ prisma/schema.prisma` 无命中 |
| 30 | `/v2/product-analytics/delivery-failures` | 不影响。投递失败排查在上游内部；我方对应面是 `notification-deliveries` 的 ops 读接口 | `src/app/api/ops/biomni/notification-deliveries/route.ts` |
| 31 | `/v2/analytics/enterprise-signal` | 不影响。企业信号是上游 BI 内部聚合 | 无对应路由 |
| 32 | `/v2/analytics/single-tenant-docdb-signal` | 不影响。单租户/文档库信号是其架构内部指标 | 无对应路由；我方是 Postgres 单实例多租户（`prisma/schema.prisma`） |
| 33 | `/v2/agent/tinker-checkpoints/validate` | 不影响。上游对 Tinker 微调检查点做校验；我方无 Tinker 训练链路（`grep -rli tinker src/` 无命中） | 同上 |

### 3.6 平台运维杂项（4 条）——多数不影响，1 条有可见面

| # | 端点族 | 是否影响可见行为 | 依据 |
|---:|---|---|---|
| 34 | `/v2/public-platform-notice` | **不影响当前可见行为**：我方无全站公告横幅；只有配额横幅 `src/components/workbench/biomni/task/QuotaBanner.tsx:9`（语义不同，是额度不足提示） | `QuotaBanner.tsx:9,28`；无「平台公告」组件 |
| 35 | `/v2/queue/` | 不影响。上游内部队列探针的根路径；我方对应可读面是 `GET /api/queue/status`（`src/app/api/queue/status/route.ts:18`） | 该文件 |
| 36 | `/v2/redoc` | 不影响终端用户。上游 API 文档页；我方对外 API 文档在 `src/app/docs/[[...slug]]/page.tsx`，不是 Redoc 渲染 | `src/app/docs/[[...slug]]/page.tsx`；`grep -rn "redoc" src/` 无命中 |
| 37 | `/v2/surveys/product-nps` | **影响**：NPS 弹层真实存在（`src/components/workbench/biomni/task/NpsSurvey.tsx:58` `POST /api/feedback`），但用的是通用反馈表，不是独立 NPS 实体：无 `score` 列、无「已提交过」服务端去重 | `NpsSurvey.tsx:58-59`；`prisma/schema.prisma:1049-1072`（Feedback 无 score） |

---

## 四、本轮判定与 route-coverage.json 不一致的地方

| 端点族 | JSON 写的 | 本轮代码事实 | 处理 |
|---|---|---|---|
| `/v2/agent/projects/` | 「conversations 不支持 projectId，侧栏在客户端按项目过滤」 | `src/app/api/conversations/route.ts:17-18` 已读 `projectId` 并下传 | **证据过期**，不改 JSON；本文件以代码为准记为「聚合清单仍缺」 |
| `/v2/files/folders` | `ours` 只列 `POST` | `src/app/api/files/folder/route.ts:111` 已有 `PATCH`（目录改名，20261125 第六波改判） | JSON 的 `ours` 数组未同步 `PATCH`；本条 partial 的「缺」仍是 GET/DELETE |
| `/v2/agent/` | `partial` | 若并行 PR 的 `chat-access` 合入，本条 note 里的「share invited 未校验」已不适用 | 等 PR 合入后统一复核，本轮不改 JSON |
| `/v2/files/results/copy-to-uploads/stream` | `absent` | 并行 PR 正在新增 `POST /api/files/results/copy-to-uploads`；流式端点是否同批未定 | 标注为「正由并行 PR 落地」 |

---

## 五、本轮未取证

1. **上游 128 族的具体路径形态**（除已出现在 `route-coverage.json` 的聚合前缀外）：本轮未重新抓上游 OpenAPI/流量，只沿用 `evidence-20261124/auth-evidence.json` 的端点列表。要复核需重新登录上游抓包（当前会话已过期，`docs/biomni-parity/evidence-20261124/deep-dive-manifest.json` 的 `method` 字段记录了这次抓取只做了公开静态资源）。
2. **`/v2/feedback/experience` 与 `/v2/feedback/session/` 的上游字段名**：只有端点前缀，未取得请求体/响应体样例，因此只能判定「缺 rating / 缺 conversationId」这类结构性差异，**不能**断言具体字段名。
3. **`/v2/files/project-uploads` 的上游返回结构**：未取证；只确认我方没有合并列表。
4. **WebOS/Redoc 之外的 `/v2/redoc` 具体渲染配置**：未取证，仅确认我方无 Redoc。
5. **并行 PR 的最终路径与方法**：`PATCH /api/conversations/[id]/chat-access`、`POST /api/files/results/copy-to-uploads` 来自 lead 转述，本工作树此时不存在这两个文件，**未取证到代码**。

下一轮要跑的命令：

```bash
# 复核并行 PR 是否落地
find src/app/api/conversations/'[id]' src/app/api/files/results -name route.ts
# 复核路由方法清单是否变化
find src/app/api -name route.ts | wc -l
```
