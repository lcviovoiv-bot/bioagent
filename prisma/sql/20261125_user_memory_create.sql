-- 20261125 用户级记忆表（新建）。
-- 与 prisma/schema.prisma 的 `UserMemory` 保持一致，使 `prisma db push` 成为 no-op。
-- 由 `ensure-sqlite-additive.sh` 的 create 模式（自动发现 `*_create.sql`）执行，幂等。
--
-- 为什么不是 `*_additive.sql`：additive 执行器只接受 `ALTER TABLE ... ADD COLUMN`
-- （见 src/lib/sqlite-additive.ts 的 parseAdditiveSqliteSql）。建表语句放进去会被
-- 拒绝，生产 `ensure-sqlite-additive.sh` 直接 die。新建表必须走 `*_create.sql`。
--
-- 上游 `GET/PUT /v2/users/me/memory` 是跨会话的用户级记忆文本；这里一个用户一行。
-- `content` 默认空串：没有行 = 还没写过（GET 回 updatedAt: null），空串是合法用户值。
CREATE TABLE IF NOT EXISTS "UserMemory" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "content" TEXT NOT NULL DEFAULT '',
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserMemory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserMemory_userId_key" ON "UserMemory"("userId");
