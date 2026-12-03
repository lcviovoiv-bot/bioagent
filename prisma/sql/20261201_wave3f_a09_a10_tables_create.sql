-- Wave 3F (A09 + A10 + A04/A10 additive indexes) idempotent SQLite DDL.
-- Applied by deploy/tencent-cloud/ensure-sqlite-additive.sh (apply_create_sql)
-- after all *_additive.sql files have run.
-- Only CREATE TABLE/INDEX/UNIQUE INDEX IF NOT EXISTS statements are permitted.

-- A09: Know-How skill packages (parent before children)
CREATE TABLE IF NOT EXISTS "KnowHowSkill" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "entrypoint" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'private',
  "orgVisibility" TEXT NOT NULL DEFAULT 'private',
  "ownerId" TEXT NOT NULL DEFAULT '',
  "fileCount" INTEGER NOT NULL DEFAULT 0,
  "chars" INTEGER NOT NULL DEFAULT 0,
  "bytes" INTEGER NOT NULL DEFAULT 0,
  "forkedFrom" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);

CREATE INDEX IF NOT EXISTS "KnowHowSkill_status_orgVisibility_idx" ON "KnowHowSkill"("status", "orgVisibility");
CREATE INDEX IF NOT EXISTS "KnowHowSkill_ownerId_idx" ON "KnowHowSkill"("ownerId");

CREATE TABLE IF NOT EXISTS "KnowHowFile" (
  "skillId" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "chars" INTEGER NOT NULL,
  "bytes" INTEGER NOT NULL,
  "text" TEXT NOT NULL,
  PRIMARY KEY ("skillId", "path"),
  CONSTRAINT "KnowHowFile_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "KnowHowSkill" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "KnowHowStatusEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "skillId" TEXT NOT NULL,
  "fromState" TEXT NOT NULL,
  "toState" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "KnowHowStatusEvent_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "KnowHowSkill" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "KnowHowStatusEvent_skillId_createdAt_idx" ON "KnowHowStatusEvent"("skillId", "createdAt");

-- A10: HPC / GPU jobs and Nextflow pipelines
CREATE TABLE IF NOT EXISTS "HpcJob" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "toolId" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "adapter" TEXT NOT NULL,
  "externalId" TEXT NOT NULL DEFAULT '',
  "cpus" INTEGER NOT NULL,
  "memMb" INTEGER NOT NULL,
  "timeSec" INTEGER NOT NULL,
  "accelerator" TEXT NOT NULL,
  "resultsPath" TEXT NOT NULL,
  "resultsJson" TEXT NOT NULL DEFAULT '[]',
  "logTail" TEXT NOT NULL DEFAULT '',
  "error" TEXT NOT NULL DEFAULT '',
  "seedPrompt" TEXT NOT NULL DEFAULT '',
  "paramsJson" TEXT NOT NULL DEFAULT '{}',
  "cancelRequestedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" DATETIME,
  "endedAt" DATETIME,
  CONSTRAINT "HpcJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "HpcJob_sessionId_userId_createdAt_idx" ON "HpcJob"("sessionId", "userId", "createdAt");
CREATE INDEX IF NOT EXISTS "HpcJob_userId_status_idx" ON "HpcJob"("userId", "status");

CREATE TABLE IF NOT EXISTS "HpcPipeline" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "pipelineUrl" TEXT NOT NULL,
  "revision" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "adapter" TEXT NOT NULL,
  "externalId" TEXT NOT NULL DEFAULT '',
  "workDir" TEXT NOT NULL,
  "resultsPath" TEXT NOT NULL,
  "dagJson" TEXT,
  "tasksJson" TEXT NOT NULL DEFAULT '[]',
  "reportsJson" TEXT NOT NULL DEFAULT '[]',
  "logTail" TEXT NOT NULL DEFAULT '',
  "error" TEXT NOT NULL DEFAULT '',
  "cancelRequestedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "startedAt" DATETIME,
  "endedAt" DATETIME,
  CONSTRAINT "HpcPipeline_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "HpcPipeline_sessionId_userId_createdAt_idx" ON "HpcPipeline"("sessionId", "userId", "createdAt");
CREATE INDEX IF NOT EXISTS "HpcPipeline_userId_status_idx" ON "HpcPipeline"("userId", "status");

-- A04 + A10 indexes for columns added by 20261201_wave3f_a04_a10_columns_additive.sql
CREATE INDEX IF NOT EXISTS "Conversation_sessionStatus_idx" ON "Conversation"("sessionStatus");
CREATE INDEX IF NOT EXISTS "User_gpuAccess_idx" ON "User"("gpuAccess");
