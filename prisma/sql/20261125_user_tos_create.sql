-- 20261125 服务条款接受记录（新建表）。
-- 与 prisma/schema.prisma 的 `UserTosAcceptance` 保持一致，使 `prisma db push` 成为 no-op。
-- 由 `ensure-sqlite-additive.sh` 的 create 模式（自动发现 `*_create.sql`）执行，幂等。
--
-- 为什么不是 `*_additive.sql`：additive 执行器只接受 `ALTER TABLE ... ADD COLUMN`
-- （见 src/lib/sqlite-additive.ts 的 parseAdditiveSqliteSql，shell 侧的 apply_sql 同规则）。
-- 建表语句放进去会被拒绝、生产脚本直接退出。新建表必须走 `*_create.sql`。
--
-- 一行 = 一个用户接受了一个条款版本。`@@unique(userId, version)` 让重复接受
-- 幂等：第二次插入冲突即视为已接受，`acceptedAt` 保留第一次的时间。
-- 不记 IP / User-Agent（见 W13 报告的「没做的事」）。
CREATE TABLE IF NOT EXISTS "UserTosAcceptance" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "acceptedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserTosAcceptance_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserTosAcceptance_userId_version_key" ON "UserTosAcceptance"("userId", "version");
