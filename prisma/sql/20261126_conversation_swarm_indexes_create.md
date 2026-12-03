# 20261126 会话 swarm 索引（创建）

对应 `prisma/sql/20261126_conversation_swarm_indexes_create.sql`，由
`deploy/tencent-cloud/ensure-sqlite-additive.sh` 的 create 模式（自动发现
`*_create.sql`，只接受 `CREATE TABLE / INDEX / UNIQUE INDEX ... IF NOT EXISTS`）执行，幂等。

## 为什么单独一个文件

`Conversation` 的四个 swarm 列走 `20261125_conversation_swarm_additive.sql`
（`*_additive.sql` 只允许 `ALTER TABLE ... ADD COLUMN`），而 additive 执行器**拒绝** `CREATE INDEX`。
生产库 `BIOMNI_SKIP_DB_PUSH=1`，索引没有别的途径落地：不建这个文件，产机库就永远比 schema 少两条索引，
`child-tree` 按 `parentSessionId` 列举会退化成全表扫。

## 内容

```sql
CREATE INDEX IF NOT EXISTS "Conversation_parentSessionId_idx" ON "Conversation"("parentSessionId");
CREATE INDEX IF NOT EXISTS "Conversation_rootSessionId_idx" ON "Conversation"("rootSessionId");
```

索引名与列序照 `prisma db push` 的生成物写死（`@@index` 的命名规则是
`<Table>_<col>_idx`），否则本地 db push 出来的库会多一份同名不同名的索引，
`db push` 每次都提示 drift。

## 验证

`tests/swarm-schema.test.ts` 的最后一例钉住三件事：文件只含这两条语句、名字与列对得上、
在内存库上连跑两遍幂等。另有实测：`db push` 建全量 → 删这两条索引与三张 swarm 表 →
用 create 文件重建 → 再 `db push` 报 `The database is already in sync`。
