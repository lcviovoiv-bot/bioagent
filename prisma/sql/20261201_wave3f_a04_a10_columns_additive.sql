-- Wave 3F (A04 + A10) additive columns on Conversation and User.
-- Applied idempotently by deploy/tencent-cloud/ensure-sqlite-additive.sh (apply_sql).
-- Indexes on these columns live in prisma/sql/20261201_wave3f_a09_a10_tables_create.sql.

-- column Conversation.sessionStatus
ALTER TABLE "Conversation" ADD COLUMN "sessionStatus" TEXT NOT NULL DEFAULT '';

-- column Conversation.reviewStatus
ALTER TABLE "Conversation" ADD COLUMN "reviewStatus" TEXT NOT NULL DEFAULT '';

-- column Conversation.awaitingInput
ALTER TABLE "Conversation" ADD COLUMN "awaitingInput" BOOLEAN NOT NULL DEFAULT 0;

-- column Conversation.backgroundActivityJson
ALTER TABLE "Conversation" ADD COLUMN "backgroundActivityJson" TEXT NOT NULL DEFAULT '{}';

-- column Conversation.activeChildCount
ALTER TABLE "Conversation" ADD COLUMN "activeChildCount" INTEGER NOT NULL DEFAULT 0;

-- column Conversation.waitingOnAgents
ALTER TABLE "Conversation" ADD COLUMN "waitingOnAgents" BOOLEAN NOT NULL DEFAULT 0;

-- column User.gpuAccess
ALTER TABLE "User" ADD COLUMN "gpuAccess" BOOLEAN NOT NULL DEFAULT 0;

-- column User.hpcPipelineAccess
ALTER TABLE "User" ADD COLUMN "hpcPipelineAccess" BOOLEAN NOT NULL DEFAULT 0;
