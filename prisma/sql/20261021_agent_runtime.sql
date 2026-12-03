-- Additive durable agent runtime schema. Existing billing and legacy job tables
-- are deliberately unchanged; apply with a reviewed SQLite migration runner.
-- AgentRun carries no "planId": the analysis plan layer is retired and
-- 20261117_drop_analysis_plan.sql drops the column. Keeping it here would make a
-- fresh database (prisma db push) disagree with this bootstrap DDL.
CREATE TABLE IF NOT EXISTS "AgentRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "conversationId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "engineVersion" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "inputHash" TEXT NOT NULL,
  "approvedPlanRevisionId" TEXT,
  "billingJobId" TEXT UNIQUE,
  "billingSettledAt" DATETIME,
  "budgetJson" TEXT NOT NULL DEFAULT '{}',
  "consumedJson" TEXT NOT NULL DEFAULT '{}',
  "workerLeaseToken" TEXT,
  "workerLeaseUntil" DATETIME,
  "attempt" INTEGER NOT NULL DEFAULT 0,
  "cancelRequestedAt" DATETIME,
  "errorCode" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" DATETIME,
  "endedAt" DATETIME,
  CONSTRAINT "AgentRun_userId_idempotencyKey_key" UNIQUE ("userId", "idempotencyKey")
);
CREATE INDEX IF NOT EXISTS "AgentRun_userId_createdAt_idx" ON "AgentRun"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "AgentRun_projectId_createdAt_idx" ON "AgentRun"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "AgentRun_status_workerLeaseUntil_idx" ON "AgentRun"("status", "workerLeaseUntil");
CREATE INDEX IF NOT EXISTS "AgentRun_status_billingSettledAt_idx" ON "AgentRun"("status", "billingSettledAt");

CREATE TABLE IF NOT EXISTS "AgentRunEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "seq" INTEGER NOT NULL,
  "type" TEXT NOT NULL,
  "payloadJson" TEXT NOT NULL DEFAULT '{}',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AgentRunEvent_runId_seq_key" UNIQUE ("runId", "seq")
);
CREATE INDEX IF NOT EXISTS "AgentRunEvent_runId_createdAt_idx" ON "AgentRunEvent"("runId", "createdAt");

CREATE TABLE IF NOT EXISTS "AgentToolInvocation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "callId" TEXT NOT NULL,
  "toolName" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'started',
  "argsDigest" TEXT NOT NULL,
  "resultJson" TEXT,
  "errorCode" TEXT,
  "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endedAt" DATETIME,
  CONSTRAINT "AgentToolInvocation_runId_callId_key" UNIQUE ("runId", "callId")
);
CREATE INDEX IF NOT EXISTS "AgentToolInvocation_runId_startedAt_idx" ON "AgentToolInvocation"("runId", "startedAt");

CREATE TABLE IF NOT EXISTS "AgentPlanRevision" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "planJson" TEXT NOT NULL,
  "inputHash" TEXT NOT NULL,
  "budgetJson" TEXT NOT NULL DEFAULT '{}',
  "approvedByUserId" TEXT,
  "approvedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AgentPlanRevision_runId_revision_key" UNIQUE ("runId", "revision")
);
CREATE INDEX IF NOT EXISTS "AgentPlanRevision_runId_status_idx" ON "AgentPlanRevision"("runId", "status");

CREATE TABLE IF NOT EXISTS "AgentArtifact" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "uri" TEXT NOT NULL,
  "mediaType" TEXT NOT NULL DEFAULT 'application/octet-stream',
  "sizeBytes" BIGINT NOT NULL DEFAULT 0,
  "sha256" TEXT NOT NULL,
  "metadataJson" TEXT NOT NULL DEFAULT '{}',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "AgentArtifact_runId_createdAt_idx" ON "AgentArtifact"("runId", "createdAt");
CREATE INDEX IF NOT EXISTS "AgentArtifact_ownerUserId_projectId_idx" ON "AgentArtifact"("ownerUserId", "projectId");
