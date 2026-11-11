-- WP7-f: recurring agent task definition (additive, no existing table touched).
-- Prisma `db push` creates the same table from prisma/schema.prisma; this file is
-- the reviewed artifact for SQL-only migrations and is safe to re-run.
CREATE TABLE IF NOT EXISTS "ScheduledTask" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "conversationId" TEXT,
  "title" TEXT NOT NULL DEFAULT '',
  "prompt" TEXT NOT NULL,
  "intervalMinutes" INTEGER NOT NULL DEFAULT 1440,
  "status" TEXT NOT NULL DEFAULT 'active',
  "nextRunAt" DATETIME NOT NULL,
  "lastRunAt" DATETIME,
  "leaseToken" TEXT,
  "leaseUntil" DATETIME,
  "failureCount" INTEGER NOT NULL DEFAULT 0,
  "budgetFen" INTEGER NOT NULL DEFAULT 0,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ScheduledTask_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "ScheduledTask_status_nextRunAt_idx" ON "ScheduledTask"("status", "nextRunAt");
CREATE INDEX IF NOT EXISTS "ScheduledTask_userId_idx" ON "ScheduledTask"("userId");
