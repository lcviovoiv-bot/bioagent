# Biomni 数据库结构对照

日期：2026-11-10。生产库是 SQLite：`/opt/biogenius/app/prisma/dev.db`。生产环境 `BIOGENIUS_SKIP_DB_PUSH=1`，只允许加表、加列。这次没有删表，也没有改钱包。

## 依据（什么是证据，什么是推断）

开源 `upstream/biomni`（snap-stanford，0.0.8）**没有**应用数据库，也没有 Project / Task / File 模型。它是 Python agent：`a1.py`、工具函数、数据湖目录。`biomni/tool/schema_db/*.pkl` 是外部生物数据库的接口缓存，不是本产品的表。

权威结构是托管 Phylo API（`Phylo API — V1`，`https://api.phylo.bio/v1`）：

- `docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json`
- 同目录 `REPORT.md`
- `docs/biomni-rebuild/biomni-deep-audit-20261108/SUMMARY.md`（F1）
- `docs/biomni-rebuild/biomni-deep-audit-20261108/07_DOCS_FACTS.md`（计费、模型档、并发；没有另给一套表）

下面这些文件是历史材料，**不**当结构依据：`docs/FLOW-REVIEW.md`、`BIOGENIUS-DEEP-DIVE.md`、2026-11-04 的对话记录。

网站抓包（`_ui_capture/pages/_api_projects.json`、`_api_sessions_proj_8c9b116ac5.json`）能看到更宽的会话对象（`session_id`、`notebook_path`、队列、沙箱唤醒时间、分享 token 等）。那些字段**不在** Phylo OpenAPI 的 Project / Task / Message / File / ResultFile 里，所以这次**不建列**。数据湖仍是文件系统目录（`upstream/biomni/biomni/env_desc.py`，`src/lib/agent/biomni/data-lake.ts`），**不建表**。

| 结论 | 来源 |
|---|---|
| 证据 | OpenAPI 里的字段名、枚举、空值 |
| 推断 | 旧库没有的值，回填时用空或用当时已经能证明的事实（例如只有 `context.cancelled` 能证明任务已取消） |
| 不采用 | 网站会话上多出来的运行时字段；开源仓库里的 pkl |

## 新表（Phylo 实体）

旧表保留。新表用原来的 id，方便对上现有 API。SQL：`prisma/sql/20261110_biomni_entities.sql`。

| Phylo 对象 | 新表 | 从哪张旧表抄 | 动作 |
|---|---|---|---|
| Project（`title`、`description`、`updated_at`） | `BiomniProject` | `Project`。`name` → `title`。旧表没有 `updatedAt`，回填后 `updatedAt` 为空，直到有人改项目 | 旁路新表。旧 `Project` 保留 |
| Task（`status`、`error`、`project_id`、`title`、`platform`、`model`、`plan_mode`、`auto_mode`、`reviews`） | `BiomniTask` | `Conversation`。一条会话一行任务 | 旁路新表。状态改读这张表，不再从 `Conversation.context` 猜 |
| Message（内容块 `text` / `tool_use` / `tool_result`、`status`、`completed_at`、`platform`、`input.file_ids`） | `BiomniMessage` | `Message` | 旁路新表 |
| 工具调用 | `BiomniToolCall` | 消息 payload 里的 `tool_call` / `tool_result` / A1 的 `execute`+`observation` | 内容块的查询副本。OpenAPI 没有单独的 Tool 资源，块在 `contentJson` |
| File（`purpose` = input 或 output，`size_bytes`、`mime_type`、可选 `task_id`） | `BiomniFile` | 上传：`ProjectFile`（非结果）和 `DatasetObject` → input。内核结果和 `AgentArtifact` → output | 旁路新表。对外 id 仍是原来的文件 id |
| ResultFile（`task_id`、可选 `message_id`、`name`、`size_bytes`、`mime_type`） | `BiomniResultFile` | 消息上的结果附件、`.../out/<会话>/` 下的 `ProjectFile`、能对上会话的 `AgentArtifact` | 单独的表，不和 File 混成一张 |
| 数据湖 | 无 | 磁盘目录 | 保持文件系统 |
| 用户、积分、钱包、订阅 | 无新表 | `User`、`UserWallet`、`WalletLedger`、`TaskBill`、`SubscriptionUsage`、`ProSubscription` 等 | **原样保留** |

`CreateTaskRequest` 里还有 `disable_fallbacks`。任务表存了这一列，避免创建任务时丢掉已校验的开关。

### 状态怎么填（回填）

旧 `Conversation` 没有 Phylo 的 `idle | running | completed | cancelled | failed`。

- `context` 里 `cancelled: true` → `cancelled`。这是旧数据里能证明的唯一终态。
- 其余历史会话 → `idle`。不把“有过助手回复”猜成 `completed`。
- 新的对话：用户消息写入后为 `running`，助手消息写入后为 `completed`。取消接口写成 `cancelled`，并且不会被后面的写入改回去。
- `error` 只在 `failed` 时有对象。历史行没有失败原因，回填为空。
- `reviews`：消息 payload 里已经有 `scienceReview` 的，记一条 OpenAPI 的 `scientific_review`（`status: done`）。审查正文仍在消息 payload 里，因为 OpenAPI 的 review 对象只有状态、时间和 `message_id`。
- `model`：历史会话没有 standard / fast / max，留空。公开 API 新建任务时写入调用方传的档。
- `platform`：历史会话记 `web`（产品界面创建，旧列里没有这个字段）。公开 API 新建的记 `api`。回填之后，公开任务接口上的 `platform` 会从过去写死的 `api` 变成表里的值。
- `completed_at`：历史消息没有结束时间。已完成的消息用它自己的 `createdAt`，表示“这条记录写完的时间”，不是另测的模型耗时。

## 旧表怎么处理

| 旧表 | 动作 | 说明 |
|---|---|---|
| `Project` | 保留，并抄到 `BiomniProject` | 不改名、不删 |
| `Conversation` | 保留，并抄到 `BiomniTask` | 任务列表在有新行时读 `BiomniTask.status` |
| `Message` | 保留，并抄到 `BiomniMessage` | 内容块在新表 |
| `ProjectFile` | 保留，并抄到 `BiomniFile` / `BiomniResultFile` | 内核输出同时是 output 文件和 ResultFile |
| `Dataset` / `DatasetObject` | 保留，对象抄到 `BiomniFile`（input） | 公开文件列表在数据集都已抄完之后才改读新表，避免抄到一半把文件藏起来 |
| `AgentArtifact` | 保留，并抄到 output `BiomniFile`；能对上 `AgentRun.conversationId` 的再抄到 `BiomniResultFile` | 对不上会话的只有 File，没有 ResultFile |
| `AgentRun` 及 A1 运行时证明表（`AgentExecutionGrant`、`Runtime*` 等） | 保留 | 这是执行控制面，不是 Phylo 的产品对象 |
| `AnalysisPlan` | **标记废弃** | SKU / 分析计划。这次不删、不改写入。等去掉 SKU 的改动合并后，由主人决定是否 DROP |
| `Job`、`TaskBill`、`ExecutionLedger` | 保留 | 作业和账单仍挂在这里。`Job.planId` 是 SKU 关联，列先留着 |
| `UserWallet`、`WalletLedger`、`RechargeOrder`、`PaymentOrder`、`Invoice*`、`SubscriptionUsage`、`ProSubscription`、`ProCheckout` | 保留 | 积分和付款。回填前后会核对行数和金额，不一致就报错 |
| `ParamTune` | 保留 | 流水线失败补丁，偏 SKU。这次不动 |
| 组织、登录、通知、设置、API key | 保留 | 不是这次要换的产品对象 |

## 代码读哪张表

有新行就读新表，没有就仍读旧表。表还没建时，写入失败被吃掉，聊天和旧接口继续可用。

- 公开 `GET/POST /projects`：有 `BiomniProject` 时用它的 `title` / `description` / `updated_at`。
- 公开任务 `GET/POST`：有 `BiomniTask` 时用它的 `status`、`model`、`plan_mode`、`auto_mode`、`reviews`。不再只看 `taskView(Conversation.context)`。
- 公开消息：有 `BiomniMessage` 时返回内容块、`status`、`completed_at`、`platform`、`input.file_ids`。
- 公开结果：在原有消息附件之外，合并 `BiomniResultFile`。原来的 `<messageId>:<index>` 下载 id 保留。
- 公开文件：只有该项目的 `DatasetObject` 都已抄进 `BiomniFile` 时，列表才改读新表。
- A1 对话（`src/lib/agent/engine.ts`）和内核结果（`kernel-artifacts.ts`）写入新表，同时仍写旧的 `Message` / `ProjectFile`。
- 工人进程在运行成功提交之后，把 `AgentArtifact` 抄到新表。

## 主人在服务器上的步骤

不要在本机对生产库执行。先备份。

```bash
# 1. 备份。脚本在仓库里：deploy/tencent-cloud/backup-db.sh
bash /opt/biogenius/app/deploy/tencent-cloud/backup-db.sh

# 2. 只建新表（可重复执行，没有 DROP）
sqlite3 /opt/biogenius/app/prisma/dev.db < /opt/biogenius/app/prisma/sql/20261110_biomni_entities.sql

# 3. 先看会抄多少行，不写入
cd /opt/biogenius/app
DATABASE_URL='file:/opt/biogenius/app/prisma/dev.db' \
  npx tsx scripts/biomni-schema-backfill.ts --allow-production-path

# 4. 确认条数合理后再写入。再跑一次应该还是同样的行数
DATABASE_URL='file:/opt/biogenius/app/prisma/dev.db' \
  npx tsx scripts/biomni-schema-backfill.ts --apply --allow-production-path
```

保持 `BIOGENIUS_SKIP_DB_PUSH=1`。不要跑 `prisma db push --accept-data-loss`。

本地默认是演习（`--dry-run` 就是不带 `--apply`）。路径里出现 `/opt/biogenius` 时，必须带 `--allow-production-path`，避免误连生产库。

## 以后要主人点头才能做的破坏性步骤

1. `DROP TABLE "AnalysisPlan"`，以及只为 SKU 计划服务的写入。`Job.planId` 是否去掉另说。
2. 确认所有读路径都改到新表之后，再删 `Conversation`、`Message`（或停止双写）。在那之前删了会丢聊天。
3. 确认文件下载都走 `BiomniFile` / `BiomniResultFile` 之后，再考虑 `ProjectFile`、`Dataset`、`DatasetObject`。
4. 不删除钱包、账单、支付、订阅表。
5. 不删除 `AgentRun` 和运行时证明表；它们不是 Phylo 的 Project/Task/File。
6. 网站会话上的 notebook、队列、沙箱字段，要加列的话另开一次，并带抓包证据。这次故意没加。
