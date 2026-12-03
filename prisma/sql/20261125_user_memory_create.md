# 20261125 用户级记忆表（新建）

对应 `prisma/sql/20261125_user_memory_create.sql`，由
`deploy/tencent-cloud/ensure-sqlite-additive.sh` 的 create 模式
（`*_create.sql`，只接受 `CREATE ... IF NOT EXISTS`）执行，幂等。

## 表

```sql
UserMemory(id, userId, content, updatedAt)
  UNIQUE(userId)
  FOREIGN KEY userId -> User(id) ON DELETE CASCADE
```

- `content` 默认 `''`；没有行 = 用户从未写过（GET 回 `updatedAt: null`），
  空串是合法的用户值（写入空串会留下一个 `updatedAt`）。
- `updatedAt` 由写入方显式赋值（Prisma 的 `@updatedAt` 只在 typed client 里生效，
  本项目的写路径走 raw SQL，见 `src/lib/users/memory.ts`）。
- 一个用户只有一条文本。不做历史版本、不做自动抽取。

## 为什么新建而不是加列

上游 `GET/PUT /v2/users/me/memory` 是独立的用户级资源，不是 `User` 上的一个开关，
也没有既有列可以承载。SQLite 的 `ADD COLUMN` 不能建带外键的新实体，因此按仓库惯例
用 `*_create.sql`。

**注意**：文件名不是 `*_additive.sql`。additive 执行器（`src/lib/sqlite-additive.ts`）
只认 `ALTER TABLE ... ADD COLUMN`，建表语句会抛 `refusing non-additive SQL`，
生产脚本会直接退出。建表只能走 create 模式。

## 执行

```bash
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

新库由 `prisma db push` 直接建表；生产库（`BIOMNI_SKIP_DB_PUSH=1`）走上面的脚本。
`CREATE TABLE IF NOT EXISTS` + `CREATE UNIQUE INDEX IF NOT EXISTS`，连跑两遍是 no-op。

## 回滚

记忆是用户自己写的数据，不建议 DROP。真要退就停用 `/api/users/me/memory`（404）
并让注入开关 `BIOMNI_USER_MEMORY_INJECT=0` 关掉注入，表留着。
