# Conversation 的 Swarm 字段（agentSwarm / parentSessionId / rootSessionId / descendantCount）

对应 `prisma/sql/20261125_conversation_swarm_additive.sql`，由
`deploy/tencent-cloud/ensure-sqlite-additive.sh` 自动发现并执行（幂等）。

## 加了什么

| 列 | 类型 | 默认 | 含义 |
| --- | --- | --- | --- |
| `Conversation.agentSwarm` | `BOOLEAN` | `0` | 会话级的 Biomni Swarm 开关；普通会话恒 false |
| `Conversation.parentSessionId` | `TEXT`（可空） | `NULL` | 父会话；`NULL` = 根会话 |
| `Conversation.rootSessionId` | `TEXT`（可空） | `NULL` | 整棵树的根；`NULL` = 自己就是根 |
| `Conversation.descendantCount` | `INTEGER` | `0` | 后代计数；本轮无写入方，恒 0 |

## 为什么是四列、为什么都不带外键

上游把「子任务」实现成**普通 session**，靠 `agent_swarm` / `parent_session_id` /
`root_session_id` / `descendant_count` 串树（前端 `isSwarm = agent_swarm===true ||
parent_session_id || descendant_count>0`）。没有 swarm 实体表，也没有 child-task 表。
所以这里只加列、不建表、不建外键：

- 外键会要求父行存在并在删除时级联，而会话删除/归档的语义还没定；
- 上游的树是逻辑树，父会话被删后子会话仍然可读（孤儿），我们保持同样形状。

`agentSwarm` 用 `BOOLEAN NOT NULL DEFAULT 0`：老会话读到 false，单会话语义不变。
`descendantCount` 用 `INTEGER NOT NULL DEFAULT 0`：SQLite 的 `ADD COLUMN` 不允许
`NOT NULL` 没有常量默认值，计数列必须带 `DEFAULT 0`。

## 执行器门禁的一次扩展（必须记账）

`ensure-sqlite-additive.sh` 原先只接受 `TEXT` / `DATETIME` / `BOOLEAN` 三种形态。
本文件需要 `INTEGER NOT NULL DEFAULT 0`，所以同一提交里给执行器**精确**加了一条
分支（只认 `DEFAULT 0`，不支持任意整数默认值），并同步放宽
`src/lib/sqlite-additive.ts` 的 `ALTER_LINE`（`TEXT|DATETIME|BOOLEAN|INTEGER`，
默认值只允许带引号字面量或 `0`/`1`）。除此之外没有放宽任何形态：
`DROP COLUMN` / `DROP TABLE` / 重建表仍然会被拒绝。

## 幂等性

四条 `ALTER TABLE ... ADD COLUMN`，每列带 `-- column Conversation.<x>` 标记。
执行器先用 `pragma_table_info` 判断列是否已存在，存在就 `ok` 跳过；
`ADD COLUMN` 不重写既有行，跑前跑后比对行数（变了就 die）。连跑两遍不报错。

## 应用方式（生产）

`deploy/tencent-cloud/deploy.sh` 的 `prepare_release` 阶段在**启动新版本之前**调用
执行器，正常发版不需要额外操作。手工补跑：

```bash
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

单文件形式：

```bash
SQL_FILE=prisma/sql/20261125_conversation_swarm_additive.sql \
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

**顺序要求**：先迁移、后启用新代码。child-tree 的读路径会 `select agentSwarm,
parentSessionId, rootSessionId, descendantCount`，列不存在时 Prisma 直接报错。
可加列对旧代码不可见，所以这个顺序是安全的。

禁止用 `prisma db push` 代替：A1/Runtime 表由评审 SQL 建，`db push` 会想删掉它们。

## 回滚

回滚代码即可：旧代码不读这四列，留着无副作用。真要清列（SQLite 3.35+）：

```sql
ALTER TABLE "Conversation" DROP COLUMN "agentSwarm";
ALTER TABLE "Conversation" DROP COLUMN "parentSessionId";
ALTER TABLE "Conversation" DROP COLUMN "rootSessionId";
ALTER TABLE "Conversation" DROP COLUMN "descendantCount";
```

## 验证

```bash
npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/conversation-swarm.test.ts
```

测试在内存 SQLite 上把内置迁移与本文件拼在一起真跑两遍（幂等），并断言老行读到
`agentSwarm=0 / parentSessionId=NULL / rootSessionId=NULL / descendantCount=0`。
