# 公开任务 API 与协作面验收（2026-11-26）

- 基线：`origin/main` = `a4bd7d98`
- 工作树：`D:/Temp/bioagent-api-accept-1126`，分支 `codex/api-v1-acceptance-1126`
- 上游契约：`docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json`（`Task` / `CreateTaskRequest` / `SendMessageRequest` / `Message` / `TaskScientificReview` / `TaskReviewAck`）
- 逐条临时提示：`docs/biomni-parity/API-PARTIAL-NOTICES.md:14-18`（第 1–5 项各占一行，落地后必须同步删除）
- 路由账本：`docs/biomni-parity/ROUTE-COVERAGE-20261125.md` / `route-coverage.json`（128 条前缀，计数 40 covered / 39 partial / 12 absent / 37 internal）

> 账本定位：`route-coverage.json` 只盘上游 `/v2/*` 的 128 个前缀，**不包含** `/api/v1/experimental/tasks`（公开任务 API 是我方按上游 OpenAPI 另建的 v1 面）。因此第 1–5 项只能按 OpenAPI + 提示台账 + 代码/测试判定；第 6–10 项在账本里有直接对应行（`/v2/artifact-shares`、`/v2/files/move-to-path`、`/v2/files/folders/move/stream`、`/v2/agent/`、`/v2/files/results/copy-to-uploads/stream`），下表逐条引用。

## 一、逐项结论

| # | 项 | 代码位置（file:line） | 现状 | 证据（测试名 / 请求响应片段） | 缺口 | 下一步 |
|---|---|---|---|---|---|---|
| 1 | 追问能携带 `file_ids` 与 `skill` | `src/lib/api-keys/public-view.ts:182-188`（`validateSendMessageInput` 对这两个键直接返回 `unsupported_field`）；`src/app/api/v1/experimental/tasks/[id]/messages/route.ts:97-99` | **缺失** | `tests/api-v1-task-lifecycle.test.ts`「file_ids 被显式拒绝…」「skill 被显式拒绝…」：POST body `{content:"看图",file_ids:[...]}` → `400 {"type":"error","error":{"code":"unsupported_field"}}`；`API-PARTIAL-NOTICES.md:14` 同口径 | 邮件契约允许的两个字段被拒；没有「文件挂载进轮次」「按技能执行」的执行链路 | 先把 `file_ids` 映射到项目文件/上传附件并进入引擎输入，再把 `skill` 解析成技能目录条目；两者真正生效后删除提示台账第 1 行 |
| 2 | 任务详情的响应里有 `reviews` 与 `error` | `src/lib/api-keys/public-view.ts:11-19`（`PublicTask` 类型无此二字段）、`:101-121`（`taskView` 只拼 7 个键） | **缺失** | `tests/api-v1-task-lifecycle.test.ts`「Task 只返回核心字段…」：键集恰为 `created_at,id,platform,project_id,status,title,type`，`"reviews" in task === false`、`"error" in task === false`；失败任务（`apiTurn.status="failed", error="provider_rejected"`）仍无 `error`；`API-PARTIAL-NOTICES.md:15` 同口径 | 契约 `Task.error`（失败原因）与 `Task.reviews`（复核条目）都未投影 | 先把 `context.apiTurn.error` 投影成 `{type:"invalid_request_error",code,message}`；`reviews` 需要任务级复核记录（见第 3 项） |
| 3 | 复核是写后读回 | 写：`src/lib/science-review/task-review.ts:149-157`（写 `message.payload.scienceReview`）；路由：`src/app/api/v1/experimental/tasks/[id]/review/route.ts:58-63`（`after()` 后置执行，只回 ack）；读：`src/lib/api-keys/public-view.ts:127-149`（`messageView` 只读 `content`） | **缺失** | `tests/api-v1-task-lifecycle.test.ts`「复核写进消息 payload.scienceReview 后，任务与消息读面都读不回来」：模拟落库后 `GET /tasks/{id}` 无 `reviews`，`GET /tasks/{id}/messages/{messageId}` 键集无 `status/input/output` 且正文不含 `scienceReview`；上游文档 `pages/api-reference/pages/review-task.md:9` 明确「完成后 `reviews` 里出现新条目，用该条目的 `message_id` 读发现」 | 复核结果有持久化，但没有 `TaskScientificReview` 读模型，也没有任务级 `reviews` 数组；ack 的 `status:"running"` 之后无终态可查 | 建任务级复核记录（含 `message_id`、`status`、`created_at`、`error_message`），`taskView` 读取它；再删提示台账第 3 行 |
| 4 | 消息块是类型化的 | `src/lib/api-keys/public-view.ts:29-37`、`:127-149`（恒为 `[{type:"text",text}]`） | **部分** | `tests/api-v1-task-lifecycle.test.ts`「content 是类型化数组，但只出现 text 块…」：所有块都有 `type`，实测类型集合 `["text"]`；消息无 `status/input/output/finish_reason/stop_reason`。上游样例 `pages/api-reference/pages/get-message.md:88-104` 有 `text` / `tool_use` / `tool_result` 三种块 | 有类型化外壳，缺 `tool_use` / `tool_result`、`status`、`input`（`user_message_id` / `file_ids`）的映射 | 从助手 run 事件流投影工具步骤与状态；上游 block 词表已由样例固定，不需要再逆向 |
| 5 | `disable_fallbacks` / `plan_mode` / `auto_mode` 有实际执行效果 | `src/lib/api-keys/task-input.ts:98-108`（只做布尔校验）；`src/app/api/v1/experimental/tasks/route.ts:84-90`（注释自述「validated only」）、`:117-118`（解析后未再使用）、`:133-140`（context 只写 `model` / `apiTurn`） | **缺失** | `tests/api-v1-task-lifecycle.test.ts`「三个开关通过校验后被丢弃…」：三个 true + `model:"max"` 建任务后 `context` 只有 `model:"max"` 与 `apiTurn`，六种 camel/snake 键名都不存在；`API-PARTIAL-NOTICES.md:18` 同口径 | 三个开关收下即丢；没有 plan 审批门、没有自动模式分支、没有「禁止回退」的模型选择约束 | 逐个接到引擎：`disable_fallbacks` → 模型链路 fail-closed；`plan_mode` → 计划审批闸门；`auto_mode` → 自动继续策略。落地后删提示台账第 5 行 |
| 6 | 单文件指定收件人分享 | `src/lib/shares/artifact-share.ts:162-209`（建分享、`people` + grantees）、`:234-244`（撤销）、`:247-350`（四态读模型）；`src/app/api/artifact-shares/route.ts:49-82`；`src/app/api/artifact-shares/[shareId]/route.ts`；`src/app/api/shared/artifacts/[shareId]/route.ts` | **实现** | `tests/collab-file-share.test.ts`「建分享…」「收件人能下字节；撤销后…」：POST 单文件 → 201 `available,fileCount:1`；收件人 `GET /api/shared/artifacts/{id}` 可见 `report.csv`、陌生人与匿名 `not_shared_with_viewer` 且 `files:[]`；DELETE → `{state:"revoked"}`，字节通道 410；缺收件人 400 `grantee_required`、越权产物 404 `artifact_not_found`。账本 `/v2/artifact-shares` = covered | 无（单文件、指定收件人、撤销、冲突/不存在均覆盖） | 保持；`audience:"workspace"` 的项目级收窄在 B3 落地后再复核 |
| 7 | 跨项目目标选择 | 文件：`src/lib/files/cross-project-move.ts:69-130`（`dest_project_id`、冲突 409、文件夹拒绝）；路由 `src/app/api/files/[id]/move/route.ts:30-51`。任务：`src/lib/projects/task-move.ts:36-63`；`src/app/api/conversations/[id]/route.ts:212-222` | **实现** | `tests/collab-file-share.test.ts`「文件跨项目搬移…」：POST `{dest_project_id:P2}` → 200 `moved:true`，库 `projectId=P2`、字节在新位置/旧位置消失；目标同名 → 409 `dest_conflict` 且源不动；「任务跨项目搬移：活跃 run 时拒绝」：`checkConversationMove` → `{movable:false,reason:"cannot_move_sandbox_active"}`。账本 `/v2/files/move-to-path` = covered；任务成功搬移另由 `tests/conversation-move-guard.test.ts` 覆盖 | 任务搬移的**成功写库**在本工作树无法实跑：生成版 Prisma Client 早于 `sharedWithProjectId` 列（`Unknown argument`），需 CI `prisma generate` 后才能跑完整链路 | 不改代码；PR 的 CI 会重新生成客户端并跑到 `conversation-move-guard` |
| 8 | 任务交接（handoff） | 无实现。上游 `PATCH /v2/agent/{sessionId}/chat-access {target_user_id}`（`docs/biomni-parity/DEEP-DIVE-20261124-result-collab.md:144`）；我方 `src/app/api/conversations/[id]/route.ts:205-211` 的 body 只有 `title`/`projectId` | **缺失** | `tests/collab-file-share.test.ts`「没有 chat-access 端点…」：`src/app/api/conversations/[id]/chat-access/route.ts` 不存在，路由源码不含 `target_user_id|targetUserId|chat-access|handoff`；「workspace 里也没有承接交接的其它端点」递归扫描 `src/app/api` 无命中。账本 `/v2/agent/` = partial，note 未列 chat-access；`CAPABILITY-GAPS-20261124.md:57` 亦记「未验，不落代码」 | 没有「把任务交给另一个用户」的资源与权限转移语义 | 先确认上游 `chat-access` 的可见性语义（对方收到什么、原 owner 失去什么），再建端点；不要只改 `userId` |
| 9 | 目录移动 | 同项目改名：`src/app/api/files/folder/route.ts:98-300`（有界同步，重名 409、不可写 403、超 500 行 409 `folder_rename_requires_stream`）；跨项目文件夹：`src/lib/files/cross-project-move.ts:78` 显式 `folder_move_requires_stream` | **部分** | `tests/collab-file-share.test.ts`「同项目目录改名…」「目录重名冲突 409…」：PATCH `{path:"folders/<id>",name:"raw-data"}` → 200 `renamed:1`，显式目录只改 `name`、`relPath` 句柄不变、子文件字节仍在；改名到已占用名 → 409 `folder_name_conflict` 且名称未变；跨项目搬文件夹 → 400 `folder_move_requires_stream`。账本 `/v2/files/folders/rename` = covered、`/v2/files/folders/move/stream` = partial | 目录**跨项目移动**没有实现（上游是 SSE 进度流）；`/v2/files/folders` 那条 note 仍写「无目录重命名」，与同账本 `folders/rename` = covered 自相矛盾 | 更正账本 `/v2/files/folders` 的 note；跨项目目录移动需要先定进度流协议，不在本波 |
| 10 | 结果集复制 | 无实现。最近的替代是 run artifacts 发布：`src/app/api/agent-runs/[id]/republish/route.ts`、`src/lib/agent/runtime/artifact-publish.ts:74-106`（发布到 `out/<conversationId>/`，幂等、部分失败进 `failed[]`） | **缺失** | `tests/collab-file-share.test.ts`「上游 results/copy-to-uploads 没有对应端点」：`src/app/api/files/results/copy-to-uploads/route.ts` 与 `src/app/api/files/results/route.ts` 都不存在；存在的是 `republish` 与 `artifacts/archive`。账本 `/v2/files/results/copy-to-uploads/stream` = **absent** | 「把一次结果集复制进 uploads（in/）」的实体与端点都没有；现有发布只到 `out/`，方向不同 | 先确认产品是否需要该动作；需要则建结果集 → 项目 `in/` 的批量复制（含部分失败清单），否则在对外文档里明确不支持 |

## 二、测试与运行结果

新增两个文件，均可在本地直接跑（临时 SQLite + 直接调用 Route Handler，不起 HTTP 服务）：

```bash
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/api-v1-task-lifecycle.test.ts
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/collab-file-share.test.ts
node scripts/check-reviewed-ci-coverage.mjs --strict
```

实跑输出（摘要）：

```text
# tests/api-v1-task-lifecycle.test.ts
ok 1 - 1. 追问携带 file_ids / skill
ok 2 - 2. 任务详情的 reviews 与 error
ok 3 - 3. 复核的写后读回
ok 4 - 4. 消息块类型化
ok 5 - 5. plan_mode / auto_mode / disable_fallbacks
ok 6 - 贯穿链路：创建 → 追问 → 复核前置 → 结果下载 → 独立复算
# tests 12   # pass 12   # fail 0

# tests/collab-file-share.test.ts
ok 1 - 6. 单文件指定收件人分享
ok 2 - 7. 跨项目目标选择
ok 3 - 8. 任务交接（handoff）
ok 4 - 9. 目录移动
ok 5 - 10. 结果集复制
# tests 11   # pass 11   # fail 0

[ci-coverage] STRUCTURE PASS — 45 reviewed tests covered; pending=0.
```

贯穿链路用例核对的具体对象：

| 对象 | 核对方式 |
|---|---|
| 正文 | 两轮追问后助手消息 `content` 仍为 `[{type:"text"}]`，无工具块（第 4 项缺口在同一条链上复现） |
| CSV | `result.csv` 字节读回后按行解析，得到 `BRCA1,0.91` / `TP53,0.44`，与写入一致 |
| ZIP | `results.zip` 前 4 字节为 `PK\x05\x06`（EOCD），`Content-Length` 与落盘字节数一致 |
| manifest | `manifest.json` 声明的 `bytes` / `sha256` 与下载字节**独立重算**一致（不信任响应里的 `size_bytes`） |
| 工具步骤 | `GET /messages/{id}` 的块类型集合为 `["text"]`，无 `tool_use` / `tool_result` |
| 账务终态 | 确定性引擎（`BIOMNI_CHAT_LLM=0`）两轮之后 `UserWallet.availableFen` / `frozenFen` 与创建前完全相同 |

## 三、本次改动

| 文件 | 改动 | 为什么 |
|---|---|---|
| `tests/api-v1-task-lifecycle.test.ts` | 新增 12 个用例 | 第 1–5 项的验收基线；缺口用「显式拒绝 / 字段缺失」钉住，能力落地时测试会失败并提醒同步删提示台账 |
| `tests/collab-file-share.test.ts` | 新增 11 个用例 | 第 6–10 项：6/7/9 的可用部分走真实路由；8/10 与跨项目文件夹用「端点不存在 / 显式拒绝」留证 |
| `.github/workflows/ci.yml:62-63` | 新增一步，跑上述两个文件 | 让新测试真正进入评审 CI，而不是只存在于本地 |
| `scripts/check-reviewed-ci-coverage.mjs:68-69` | 登记两个测试（`api-v1-acceptance`，merged） | 覆盖门禁要求「登记的文件必须被启用中的 workflow 跑到」 |

未改 `src/**`。本波十项里没有可以「局部修掉」的明确 bug：第 1/2/3/5 项都要新增数据投影或执行分支，第 8/10 项缺实体，第 9 项缺进度流协议；按任务约束不做重构、不半实现。

## 四、需要逆向深挖才能定论的点

1. **`chat-access` 的真实语义**（第 8 项）：`DEEP-DIVE-20261124-result-collab.md:144` 只证明请求形状（`{target_user_id}`），没有证明交接后原 owner 是否仍可见、对方是否获得写权限、是否产生系统消息。建议在 `rea` 流程里对已存客户端 chunk（`E:/work/ref-deep-20261125/chunks`）定位该菜单的 i18n key 与调用后的刷新行为，再决定数据模型。
2. **`plan_mode` 的审批门形状**（第 5 项）：上游 `CreateTaskRequest.plan_mode` 无描述字段，`start-task.md` 只给了一个 `plan_mode:true` 的示例；需要看客户端如何呈现「计划审批」与后续消息如何携带审批结果，否则容易做成一个只改状态字符串的假开关。
3. **结果集复制的产品入口**（第 10 项）：账本判 absent，但上游有 SSE 端点；需要确认入口在结果区还是上传区、复制后是否保留 `message_id` 溯源，再决定是否值得实现。
4. **typed blocks 的 `input` 字段**（第 4 项）：`Message.input` 在样例里是 `{user_message_id,file_ids}`，与我方 `file_ids` 拒绝（第 1 项）互相耦合；应先定「文件如何进入轮次」，再一次性补 `input` 与 `tool_use`，避免两次改读模型。

## 五、PR

- 分支：`codex/api-v1-acceptance-1126`
- 标题：`test(api): 公开任务 API 与协作面验收`
- 描述内贴第二节的测试输出；不合并。
