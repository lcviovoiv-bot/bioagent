-- Additive Phylo entity tables (Project, Task, Message, tool call, File, ResultFile).
-- Source of the column list: Phylo API V1 (docs/biomni-rebuild/biomni-full-audit-20261107/openapi.json).
-- CREATE TABLE / CREATE INDEX only. No DROP, ALTER, UPDATE, or DELETE.
-- Safe to re-run. Apply on a backup, then run scripts/biomni-schema-backfill.py on an offline copy.
-- Production skips `prisma db push` (BIOGENIUS_SKIP_DB_PUSH=1); this file is the create path.

CREATE TABLE IF NOT EXISTS "BiomniProject" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "legacyProjectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME
);

CREATE TABLE IF NOT EXISTS "BiomniTask" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "legacyConversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT,
    "title" TEXT,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "errorJson" TEXT NOT NULL DEFAULT '',
    "platform" TEXT NOT NULL DEFAULT 'web',
    "model" TEXT NOT NULL DEFAULT '',
    "planMode" BOOLEAN NOT NULL DEFAULT false,
    "autoMode" BOOLEAN NOT NULL DEFAULT false,
    "disableFallbacks" BOOLEAN NOT NULL DEFAULT false,
    "reviewsJson" TEXT NOT NULL DEFAULT '[]',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BiomniTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "BiomniProject" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "BiomniMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "legacyMessageId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL DEFAULT '',
    "contentJson" TEXT NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'completed',
    "finishReason" TEXT NOT NULL DEFAULT '',
    "stopReason" TEXT NOT NULL DEFAULT '',
    "error" TEXT NOT NULL DEFAULT '',
    "platform" TEXT NOT NULL DEFAULT 'web',
    "inputJson" TEXT NOT NULL DEFAULT '{}',
    "outputJson" TEXT NOT NULL DEFAULT '{}',
    "aiDisclosure" TEXT NOT NULL DEFAULT '',
    "payloadJson" TEXT NOT NULL DEFAULT '{}',
    "messageIndex" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    CONSTRAINT "BiomniMessage_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BiomniTask" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "BiomniToolCall" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "taskId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT '',
    "inputJson" TEXT NOT NULL DEFAULT '{}',
    "outputText" TEXT NOT NULL DEFAULT '',
    "ordinal" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "BiomniToolCall_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "BiomniMessage" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "BiomniFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "publicId" TEXT NOT NULL,
    "sourceKind" TEXT NOT NULL,
    "legacyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "taskId" TEXT,
    "userId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "mimeType" TEXT,
    "sizeBytes" BIGINT NOT NULL DEFAULT 0,
    "sha256" TEXT NOT NULL DEFAULT '',
    "purpose" TEXT NOT NULL,
    "relPath" TEXT NOT NULL DEFAULT '',
    "platform" TEXT NOT NULL DEFAULT 'web',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BiomniFile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "BiomniProject" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BiomniFile_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BiomniTask" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "BiomniResultFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sourceKind" TEXT NOT NULL,
    "legacyId" TEXT NOT NULL,
    "publicResultId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL DEFAULT '',
    "userId" TEXT NOT NULL,
    "messageId" TEXT,
    "name" TEXT NOT NULL,
    "mimeType" TEXT,
    "sizeBytes" BIGINT,
    "sha256" TEXT NOT NULL DEFAULT '',
    "relPath" TEXT NOT NULL DEFAULT '',
    "downloadPath" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BiomniResultFile_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BiomniTask" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "BiomniProject_legacyProjectId_key" ON "BiomniProject"("legacyProjectId");

CREATE INDEX IF NOT EXISTS "BiomniProject_userId_createdAt_idx" ON "BiomniProject"("userId", "createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "BiomniTask_legacyConversationId_key" ON "BiomniTask"("legacyConversationId");

CREATE INDEX IF NOT EXISTS "BiomniTask_userId_createdAt_idx" ON "BiomniTask"("userId", "createdAt");

CREATE INDEX IF NOT EXISTS "BiomniTask_projectId_createdAt_idx" ON "BiomniTask"("projectId", "createdAt");

CREATE INDEX IF NOT EXISTS "BiomniTask_status_idx" ON "BiomniTask"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "BiomniMessage_legacyMessageId_key" ON "BiomniMessage"("legacyMessageId");

CREATE INDEX IF NOT EXISTS "BiomniMessage_taskId_messageIndex_idx" ON "BiomniMessage"("taskId", "messageIndex");

CREATE INDEX IF NOT EXISTS "BiomniMessage_taskId_createdAt_idx" ON "BiomniMessage"("taskId", "createdAt");

CREATE INDEX IF NOT EXISTS "BiomniToolCall_taskId_ordinal_idx" ON "BiomniToolCall"("taskId", "ordinal");

CREATE INDEX IF NOT EXISTS "BiomniToolCall_callId_idx" ON "BiomniToolCall"("callId");

CREATE UNIQUE INDEX IF NOT EXISTS "BiomniToolCall_messageId_ordinal_key" ON "BiomniToolCall"("messageId", "ordinal");

CREATE INDEX IF NOT EXISTS "BiomniFile_projectId_createdAt_idx" ON "BiomniFile"("projectId", "createdAt");

CREATE INDEX IF NOT EXISTS "BiomniFile_taskId_idx" ON "BiomniFile"("taskId");

CREATE INDEX IF NOT EXISTS "BiomniFile_userId_createdAt_idx" ON "BiomniFile"("userId", "createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "BiomniFile_sourceKind_legacyId_key" ON "BiomniFile"("sourceKind", "legacyId");

CREATE UNIQUE INDEX IF NOT EXISTS "BiomniFile_projectId_publicId_key" ON "BiomniFile"("projectId", "publicId");

CREATE INDEX IF NOT EXISTS "BiomniResultFile_taskId_createdAt_idx" ON "BiomniResultFile"("taskId", "createdAt");

CREATE INDEX IF NOT EXISTS "BiomniResultFile_publicResultId_idx" ON "BiomniResultFile"("publicResultId");

CREATE INDEX IF NOT EXISTS "BiomniResultFile_projectId_idx" ON "BiomniResultFile"("projectId");

CREATE UNIQUE INDEX IF NOT EXISTS "BiomniResultFile_sourceKind_legacyId_key" ON "BiomniResultFile"("sourceKind", "legacyId");
