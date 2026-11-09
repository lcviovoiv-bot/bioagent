-- WP7-d: delegated child task (additive; no existing table touched).
-- Prisma `db push` creates the same table from prisma/schema.prisma; this file is
-- the reviewed artifact for SQL-only migrations and is safe to re-run.
CREATE TABLE IF NOT EXISTS "SubagentTask" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "parentRunId" TEXT NOT NULL,
  "conversationId" TEXT,
  "seq" INTEGER NOT NULL DEFAULT 0,
  "name" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'researcher',
  "prompt" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "resultText" TEXT NOT NULL DEFAULT '',
  "errorCode" TEXT NOT NULL DEFAULT '',
  "traceJson" TEXT NOT NULL DEFAULT '[]',
  "budgetFen" INTEGER NOT NULL DEFAULT 0,
  "depth" INTEGER NOT NULL DEFAULT 1,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" DATETIME,
  "finishedAt" DATETIME,
  CONSTRAINT "SubagentTask_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "SubagentTask_parentRunId_seq_idx" ON "SubagentTask"("parentRunId", "seq");
CREATE INDEX IF NOT EXISTS "SubagentTask_userId_createdAt_idx" ON "SubagentTask"("userId", "createdAt");
