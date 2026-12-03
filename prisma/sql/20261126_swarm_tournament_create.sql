-- 20261126 Swarm 锦标赛两张表（新建）：假设与比较账本。
-- 与 prisma/schema.prisma 的 `SwarmIdea` / `SwarmComparison` 逐列一致；
-- 在这两张表上 `prisma db push` 必须是 no-op。
--
-- 账本的意义是**可审计**，不是分数好看：`SwarmComparison` 每行是一次两两比较，
-- 带 rationale 与 judge。没有这座账本，任何排名都不许在 UI 上叫 Elo（合同 R3），
-- 所以计数与理由必须落库，不能只活在内存或成员的散文里。
--
-- 两张都 ON DELETE CASCADE：假设与比较脱离 swarm 无法解释，留着只会污染统计。
CREATE TABLE IF NOT EXISTS "SwarmIdea" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "swarmRunId" TEXT NOT NULL,
  "round" INTEGER NOT NULL,
  "proposerMemberId" TEXT,
  "parentIdeaId" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "text" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SwarmIdea_swarmRunId_fkey" FOREIGN KEY ("swarmRunId") REFERENCES "SwarmRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "SwarmIdea_swarmRunId_round_idx" ON "SwarmIdea"("swarmRunId", "round");

CREATE INDEX IF NOT EXISTS "SwarmIdea_swarmRunId_status_idx" ON "SwarmIdea"("swarmRunId", "status");

CREATE TABLE IF NOT EXISTS "SwarmComparison" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "swarmRunId" TEXT NOT NULL,
  "aId" TEXT NOT NULL,
  "bId" TEXT NOT NULL,
  "winner" TEXT NOT NULL,
  "rationale" TEXT NOT NULL,
  "judgeMemberId" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SwarmComparison_swarmRunId_fkey" FOREIGN KEY ("swarmRunId") REFERENCES "SwarmRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "SwarmComparison_swarmRunId_idx" ON "SwarmComparison"("swarmRunId");

CREATE INDEX IF NOT EXISTS "SwarmComparison_swarmRunId_aId_idx" ON "SwarmComparison"("swarmRunId", "aId");

CREATE INDEX IF NOT EXISTS "SwarmComparison_swarmRunId_bId_idx" ON "SwarmComparison"("swarmRunId", "bId");
