# 20261125 服务条款接受记录（新建表）

对应 `prisma/sql/20261125_user_tos_create.sql`，由
`deploy/tencent-cloud/ensure-sqlite-additive.sh` 的 create 模式
（`*_create.sql`，只接受 `CREATE ... IF NOT EXISTS`）执行，幂等。

## 表

```sql
UserTosAcceptance(id, userId, version, acceptedAt)
  UNIQUE(userId, version)
  FOREIGN KEY userId -> User(id) ON DELETE CASCADE
```

- 一行 = 一个用户对**一个版本**的接受。同一用户接受多个版本会留下多行；
  版本升级不删除旧行（历史即事实）。
- `UNIQUE(userId, version)` 是幂等的实现：重复 POST 走
  `INSERT ... ON CONFLICT("userId","version") DO NOTHING`，不产生第二行，
  `acceptedAt` 保留**首次**接受时间（重复点击不刷新时间，否则「何时同意」会被
  最后一次点击覆盖）。
- `acceptedAt` 由写入方显式赋值（Prisma 的 `@default(now())` 只在 typed client
  里生效；本项目的写路径走 raw SQL，见 `src/lib/users/tos.ts`）。
- 不记 IP、User-Agent、请求头：见 `docs/biomni-parity/W13-REPORT-20261125.md`。

## 为什么新建而不是加列

这是独立实体（用户 × 版本），不是 `User` 上的一个开关；SQLite 的 `ADD COLUMN`
也不能建带外键的表。按仓库惯例用 `*_create.sql`（与
`20261125_user_memory_create.sql`、`20261124_project_members_create.sql` 一致）。

**注意**：文件名不是 `*_additive.sql`。additive 执行器
（`src/lib/sqlite-additive.ts` 与 shell 的 `apply_sql`）只认
`ALTER TABLE ... ADD COLUMN`，建表语句会被判为 `refusing non-additive SQL`，
生产脚本直接退出。

## 执行

```bash
APP_DIR=/opt/biomni/app DATABASE_URL='file:./dev.db' \
  bash deploy/tencent-cloud/ensure-sqlite-additive.sh
```

新库由 `prisma db push` 直接建表；生产库（`BIOMNI_SKIP_DB_PUSH=1`）走上面的脚本。
`CREATE TABLE IF NOT EXISTS` + `CREATE UNIQUE INDEX IF NOT EXISTS`，连跑两遍是 no-op。

## 回滚

接受记录是合规证据，不建议 DROP。真要退就停用
`/api/users/me/tos`（404）并隐藏条款页的同意按钮，表留着。
