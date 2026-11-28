# AgentRun.handoffToUserId（交接后的历史 run 读权）

对应两个文件：

| 文件 | 作用 | 执行器 |
| --- | --- | --- |
| `prisma/sql/20261128_agentrun_handoff_owner_additive.sql` | `ALTER TABLE "AgentRun" ADD COLUMN "handoffToUserId" TEXT;` | `apply_sql`（`*_additive.sql` 自动发现） |
| `prisma/sql/20261128_agentrun_handoff_owner_index_create.sql` | `CREATE INDEX IF NOT EXISTS "AgentRun_handoffToUserId_createdAt_idx"` | `apply_create_sql`（`*_create.sql` 自动发现） |

执行器先跑全部 column 文件、再跑全部 create 文件，所以索引建立时列一定已存在。

## 问题

交接（`src/lib/conversations/handoff.ts`，上游 `PATCH /v2/agent/{sessionId}/chat-access`）把
`Conversation.userId` 改到目标用户。但历史 `AgentRun.userId` 仍是原执行人——**这一列不能改**：
它同时是执行人、计费对象与 `SubscriptionUsage(kind:"job")` 的归属，改写它等于伪造
「谁跑的、谁付的钱」，已结算的账目也会对不上。

于是读路径出问题：`GET /api/agent-runs`、`/[id]`、`/[id]/trace`、`/[id]/subagents` 全部用
`where: { id, userId }` 过滤。交接完成后新归属人打开自己名下的任务，看到的是「这个任务
从没跑过」——执行记录、工具调用、产物都还在库里，只是被过滤掉了。

## 加了什么

| 列 | 默认值 | 含义 |
| --- | --- | --- |
| `AgentRun.handoffToUserId` | `NULL` | 交接接收人：**可读**这条 run 的人。`NULL` = 从没被交接，读权只归执行人 |

交接事务内对会话的全部 run 写一次（`updateMany({ where: { conversationId } })`），
审计消息 `payload.handoff.runsTransferred` 记下这一次转了多少条。

读权的唯一实现在 `src/lib/agent/runtime/run-access.ts`：

```
readable = run.userId === me || run.handoffToUserId === me
```

## 为什么是加列，而不是「按项目成员放开」

`conversation-access.ts` 的既有口径写得很清楚：**成员能读对话内容，不能写，不能看账本。**
`AgentRun` 就是账本（执行、工具调用、计费）。如果读权按项目角色判，交接会顺手把整本账
摊给项目里所有人——那是比原问题更大的越权。

交接接收人是任务的**新归属人**，不是「项目成员」，两者必须分开判，所以要一个显式字段。

## 为什么写路径不改

`POST /[id]/cancel`、`/[id]/republish`、`/[id]/subagents`（POST）、`swarm/*` 仍按 `userId` 过滤，
接收人对别人的 run 拿到的是 404。理由：

- 交接前会拒绝（`handoff_while_run_active` 409），所以交接时不存在活跃 run，没有「新归属人
  需要紧急取消」的场景。
- 放开写等于让「能读」变成「能替你取消 / 能拿你的产物重新发布」，而产物所有权仍挂在
  原执行人（`AgentArtifact.ownerUserId`）上。

## 多次交接

字段是**覆盖写**，不是追加：

- A→B：A 的历史 run 全部 `handoffToUserId = B`。
- B→C：整段历史（含 A 的与 B 的）全部改成 `C`。

结果是「当前归属人读全量历史，上一任失去读权」。B 仍能读他自己执行的那些 run（`userId = B`
分支），但读不到 A 的——B 已经不是任务归属人，也不该继续看别人的账。

## 幂等性

`apply_sql` 用 `pragma_table_info` 判断列是否存在，存在就 `ok` 跳过；`ADD COLUMN` 不重写
既有行，跑前跑后比对行数（变了就 die）。索引是 `CREATE INDEX IF NOT EXISTS`。连跑两遍
不报错。

## 应用方式（生产）

`deploy/tencent-cloud/deploy.sh` 的 `prepare_release` 阶段在**启动新版本之前**调用执行器，
正常发版不需要额外操作。手工补跑：

```bash
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

**顺序要求**：先迁移、后启用新代码。读路径会 `select handoffToUserId`，列不存在时 Prisma
直接报错，run 列表与详情会挂。可加列对旧代码不可见，所以这个顺序是安全的。

禁止用 `prisma db push` 代替：A1/Runtime 表由评审 SQL 建，`db push` 会想删掉它们。

## 回滚

回滚代码即可：旧代码不读这一列，留着无副作用。真要清列先备份再在停服窗口做：

```sql
DROP INDEX IF EXISTS "AgentRun_handoffToUserId_createdAt_idx";
ALTER TABLE "AgentRun" DROP COLUMN "handoffToUserId";
```

## 已知边界（有意为之）

- **只覆盖 `AgentRun` 这一层。** `SubagentTask.userId`、`AgentArtifact.ownerUserId`、
  `TaskBill.userId` 都没有跟着转：它们记的是「谁执行的 / 谁付的钱」，与读权无关。
  子任务列表在 run 通过授权后按 `parentRunId` 列全（不再按执行人二次过滤），
  产物列表在详情里放开到「执行人自己的产物」（`ownerUserId IN (me, run.userId)`）。
- **不做批量回填。** 存量已交接的任务（如果有）字段是 `NULL`，新归属人仍看不到历史 run。
  回填需要知道「哪次交接在哪一刻发生」，只有审计消息里有；本轮不做猜测性回填，
  需要时按 `payload.handoff.at` 与 run 的 `createdAt` 比对单独跑一次脚本。

## 验证

```bash
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 \
  tests/agentrun-handoff-read.test.ts tests/collab-handoff.test.ts
```

新用例 6 条 + 交接既有用例全绿。三次反向验证各自转红（去掉写字段 / 读权退回只看 `userId` /
改为改写 `run.userId`），恢复后 6/6。
