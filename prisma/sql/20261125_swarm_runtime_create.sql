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
-- 与上游的对齐（2026-11-26 裁决，证据 docs/biomni-parity/W15-SWARM-PERSIST-20261126.md）：
--   上游没有 swarm 实体表 —— 成员就是普通 session（`parent_session_id` 串树），
--   计划是文件（`execution_trace/SWARM.json`）而不是表。所以这三张表只是**调度账本**，
--   不是身份表：`SwarmRun.conversationId` 与 `SwarmMember.conversationId` 都唯一，
--   指向真实会话（前者根会话、后者子会话）。
--   成员列**必填**（S2.1）：派发时同事务建子会话，不存在「没有会话的成员」；
--   成员产出写在子会话的助手消息里（`payload.source = "swarm_member"`），
--   所以本表没有 `resultText` / `traceJson`，只有 `errorCode` 记失败原因。
--   轮次没有独立的上游对应物（r2 实证：轮次 = 同父兄弟批 + `builds_on` 边），
--   这里的 `SwarmRound` 只记 S3 选优的账（指标、胜者、决策理由），不表达树形。
--
-- 刻意不含的几张：SwarmNote / SwarmSteer（共享黑板与 steering，S4）在
-- `20261126_swarm_blackboard_create.sql`，SwarmIdea / SwarmComparison（锦标赛账本，
-- S5）在 `20261126_swarm_tournament_create.sql`。本文件只管 S0–S3 要用的三张；
-- 各自那批随代码一起上，仍是同一种 `*_create.sql` 形态。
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

CREATE UNIQUE INDEX IF NOT EXISTS "SwarmRun_conversationId_key" ON "SwarmRun"("conversationId");

CREATE INDEX IF NOT EXISTS "SwarmRun_parentRunId_idx" ON "SwarmRun"("parentRunId");

CREATE TABLE IF NOT EXISTS "SwarmMember" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "swarmRunId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "nodeName" TEXT NOT NULL,
  "ordinal" INTEGER NOT NULL DEFAULT 0,
  "suffix" TEXT NOT NULL DEFAULT '',
  "role" TEXT NOT NULL DEFAULT 'researcher',
  "round" INTEGER NOT NULL DEFAULT 1,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "inputJson" TEXT NOT NULL DEFAULT '{}',
  "errorCode" TEXT NOT NULL DEFAULT '',
  "budgetFen" INTEGER NOT NULL DEFAULT 0,
  "consumedFen" INTEGER NOT NULL DEFAULT 0,
  "leaseToken" TEXT,
  "leaseUntil" DATETIME,
  "startedAt" DATETIME,
  "finishedAt" DATETIME,
  CONSTRAINT "SwarmMember_swarmRunId_fkey" FOREIGN KEY ("swarmRunId") REFERENCES "SwarmRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "SwarmMember_conversationId_key" ON "SwarmMember"("conversationId");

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
