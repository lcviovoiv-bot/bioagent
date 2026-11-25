-- 20261125 Swarm 编排三张表（新建）。
-- 与 prisma/schema.prisma 的 `SwarmRun` / `SwarmMember` / `SwarmRound` 逐列一致：
-- 列顺序、类型、NOT NULL、默认值、约束名、索引名都照 `prisma db push` 的生成物写，
-- 在这三张表上 `prisma db push` 必须是 no-op。
-- 由 `ensure-sqlite-additive.sh` 的 create 模式（自动发现 `*_create.sql`）执行，幂等；
-- 该模式只接受 `CREATE TABLE IF NOT EXISTS` / `CREATE UNIQUE INDEX IF NOT EXISTS` /
-- `CREATE INDEX IF NOT EXISTS` 三种语句。
--
-- 顺序：先 SwarmRun，再挂它的两张子表。子表外键 ON DELETE CASCADE ——
-- 删一次 swarm 就带走它的成员与轮次，否则「成员数」统计会读到孤儿行。
--
-- 刻意不建的几张：SwarmNote / SwarmSteer（S4 黑板与 steering）、SwarmIdea /
-- SwarmComparison（S5 锦标赛）。它们此刻没有任何代码写，建了只是多一次生产迁移；
-- 各自那批落地时随代码一起上。
CREATE TABLE IF NOT EXISTS "SwarmRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "conversationId" TEXT,
  "parentRunId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'planning',
  "goal" TEXT NOT NULL,
  "scopeJson" TEXT NOT NULL DEFAULT '{}',
  "planJson" TEXT NOT NULL DEFAULT '{}',
  "planRevision" INTEGER NOT NULL DEFAULT 1,
  "approvedAt" DATETIME,
  "maxAgents" INTEGER NOT NULL DEFAULT 0,
  "concurrency" INTEGER NOT NULL DEFAULT 10,
  "maxRounds" INTEGER NOT NULL DEFAULT 5,
  "round" INTEGER NOT NULL DEFAULT 0,
  "repeatIf" TEXT NOT NULL DEFAULT '',
  "budgetJson" TEXT NOT NULL DEFAULT '{}',
  "consumedJson" TEXT NOT NULL DEFAULT '{}',
  "summaryFileId" TEXT,
  "errorCode" TEXT NOT NULL DEFAULT '',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" DATETIME,
  "endedAt" DATETIME
);

CREATE INDEX IF NOT EXISTS "SwarmRun_userId_status_idx" ON "SwarmRun"("userId", "status");

CREATE INDEX IF NOT EXISTS "SwarmRun_parentRunId_idx" ON "SwarmRun"("parentRunId");

CREATE TABLE IF NOT EXISTS "SwarmMember" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "swarmRunId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "nodeName" TEXT NOT NULL,
  "ordinal" INTEGER NOT NULL DEFAULT 0,
  "suffix" TEXT NOT NULL DEFAULT '',
  "role" TEXT NOT NULL DEFAULT 'researcher',
  "round" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "inputJson" TEXT NOT NULL DEFAULT '{}',
  "resultText" TEXT NOT NULL DEFAULT '',
  "traceJson" TEXT NOT NULL DEFAULT '[]',
  "errorCode" TEXT NOT NULL DEFAULT '',
  "budgetFen" INTEGER NOT NULL DEFAULT 0,
  "consumedFen" INTEGER NOT NULL DEFAULT 0,
  "leaseToken" TEXT,
  "leaseUntil" DATETIME,
  "startedAt" DATETIME,
  "finishedAt" DATETIME,
  CONSTRAINT "SwarmMember_swarmRunId_fkey" FOREIGN KEY ("swarmRunId") REFERENCES "SwarmRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "SwarmMember_swarmRunId_nodeName_ordinal_round_key" ON "SwarmMember"("swarmRunId", "nodeName", "ordinal", "round");

CREATE INDEX IF NOT EXISTS "SwarmMember_swarmRunId_status_idx" ON "SwarmMember"("swarmRunId", "status");

CREATE TABLE IF NOT EXISTS "SwarmRound" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "swarmRunId" TEXT NOT NULL,
  "index" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open',
  "metricJson" TEXT NOT NULL DEFAULT '{}',
  "bestMemberId" TEXT,
  "note" TEXT NOT NULL DEFAULT '',
  "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endedAt" DATETIME,
  CONSTRAINT "SwarmRound_swarmRunId_fkey" FOREIGN KEY ("swarmRunId") REFERENCES "SwarmRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "SwarmRound_swarmRunId_index_key" ON "SwarmRound"("swarmRunId", "index");
