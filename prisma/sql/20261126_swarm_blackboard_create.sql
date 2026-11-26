-- 20261126 Swarm 黑板与 steering 两张表（新建）。
-- 与 prisma/schema.prisma 的 `SwarmNote` / `SwarmSteer` 逐列一致：列顺序、类型、
-- NOT NULL、默认值、约束名、索引名都照 `prisma db push` 的生成物写，在这两张表上
-- `prisma db push` 必须是 no-op。
-- 由 `ensure-sqlite-additive.sh` 的 create 模式（自动发现 `*_create.sql`）执行，幂等。
--
-- 为什么这两张不并进 20261125 那份：那份已经上过产机，改它等于改历史。
-- 生产库 `BIOMNI_SKIP_DB_PUSH=1`，新表只能靠新增文件建；顺序是先发版、再跑迁移。
--
-- 两张都 ON DELETE CASCADE：黑板条目与 steer 脱离 swarm 没有意义，
-- 留着只会在「跨支连接」统计里读到孤儿行。
CREATE TABLE IF NOT EXISTS "SwarmNote" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "swarmRunId" TEXT NOT NULL,
  "round" INTEGER NOT NULL,
  "memberId" TEXT,
  "kind" TEXT NOT NULL,
  "key" TEXT NOT NULL DEFAULT '',
  "text" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SwarmNote_swarmRunId_fkey" FOREIGN KEY ("swarmRunId") REFERENCES "SwarmRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "SwarmNote_swarmRunId_key_idx" ON "SwarmNote"("swarmRunId", "key");

CREATE INDEX IF NOT EXISTS "SwarmNote_swarmRunId_round_idx" ON "SwarmNote"("swarmRunId", "round");

CREATE TABLE IF NOT EXISTS "SwarmSteer" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "swarmRunId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "appliedRound" INTEGER NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SwarmSteer_swarmRunId_fkey" FOREIGN KEY ("swarmRunId") REFERENCES "SwarmRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "SwarmSteer_swarmRunId_appliedRound_idx" ON "SwarmSteer"("swarmRunId", "appliedRound");
