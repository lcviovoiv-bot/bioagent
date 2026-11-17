-- Drop the AnalysisPlan storage (S4 of 4). DESTRUCTIVE: apply on a verified
-- backup, with the previous release still installed and the app stopped or idle.
--
-- Why Job is rebuilt instead of altered:
--   Job."planId" carries FOREIGN KEY ("planId") REFERENCES "AnalysisPlan"("id").
--   SQLite refuses `ALTER TABLE "Job" DROP COLUMN "planId"` with
--   'unknown column "planId" in foreign key definition', and with
--   PRAGMA foreign_keys=ON every Job INSERT fails once the parent table is gone.
--   The table is therefore rebuilt in place (SQLite's documented 12-step
--   procedure), keeping every row and every column the schema still models.
--   "priority" is a production-only column that predates the schema; it is
--   carried across unchanged so no data is lost.
--
--   AgentRun."planId" has no foreign key and no index/trigger/view references
--   it, so a plain DROP COLUMN is enough.
--
-- RuntimeFundingOrigin_binding reads Job, so it must come down for the rebuild
-- and go back up verbatim (SQLite's documented procedure; a dangling reference
-- fails the DROP). Its body is copied from
-- prisma/sql/20261102_runtime_funding_origin.sql and tests/drop-analysis-plan
-- asserts the two are byte-identical, so the guard cannot drift here.
--
-- Runs that were still waiting for approval under the plan-bound shape can never
-- be approved once the table is gone. They are retired here (status cancelled)
-- instead of being left as rows no reviewer can act on.
--
-- PRAGMA foreign_keys cannot be changed inside a transaction, hence the order
-- below. Apply with:
--   sqlite3 "$DB" < prisma/sql/20261117_drop_analysis_plan.sql
-- This script is single-apply: it fails loudly on a database that has already
-- been migrated rather than half-succeeding.

PRAGMA foreign_keys=OFF;

BEGIN IMMEDIATE;

DROP TRIGGER "RuntimeFundingOrigin_binding";

UPDATE "AgentRun"
SET "status"='cancelled',
    "endedAt"=CURRENT_TIMESTAMP,
    "errorCode"='plan_layer_removed'
WHERE "status"='waiting_for_approval'
  AND EXISTS (
    SELECT 1 FROM "AgentPlanRevision" r
    WHERE r."runId"="AgentRun"."id"
      AND r."revision"=1
      AND json_valid(r."planJson")
      AND json_extract(r."planJson",'$.specId') IS NULL
  );

CREATE TABLE "Job_rebuild" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "pipelineId" TEXT NOT NULL,
    "adapter" TEXT NOT NULL DEFAULT 'mock',
    "externalId" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'queued',
    "adapterStatus" TEXT NOT NULL DEFAULT '',
    "adapterElapsedSec" INTEGER NOT NULL DEFAULT 0,
    "cpus" INTEGER NOT NULL,
    "memMb" INTEGER NOT NULL,
    "timeSec" INTEGER NOT NULL,
    "logTail" TEXT NOT NULL DEFAULT '',
    "error" TEXT NOT NULL DEFAULT '',
    "forceAccruedFen" INTEGER NOT NULL DEFAULT 0,
    "workflowStage" TEXT NOT NULL DEFAULT 'plan',
    "workflowMetaJson" TEXT NOT NULL DEFAULT '{}',
    "workerLeaseUntil" DATETIME,
    "workerLeaseToken" TEXT,
    "agentId" TEXT NOT NULL DEFAULT '',
    "agentLeaseUntil" DATETIME,
    "agentLeaseToken" TEXT,
    "agentArtifactsJson" TEXT NOT NULL DEFAULT '[]',
    "startedAt" DATETIME,
    "endedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "Job_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Job_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

INSERT INTO "Job_rebuild" (
    "id","userId","projectId","pipelineId","adapter","externalId","status","adapterStatus","adapterElapsedSec",
    "cpus","memMb","timeSec","logTail","error","forceAccruedFen","workflowStage","workflowMetaJson",
    "workerLeaseUntil","workerLeaseToken","agentId","agentLeaseUntil","agentLeaseToken","agentArtifactsJson",
    "startedAt","endedAt","createdAt","updatedAt","priority"
)
SELECT
    "id","userId","projectId","pipelineId","adapter","externalId","status","adapterStatus","adapterElapsedSec",
    "cpus","memMb","timeSec","logTail","error","forceAccruedFen","workflowStage","workflowMetaJson",
    "workerLeaseUntil","workerLeaseToken","agentId","agentLeaseUntil","agentLeaseToken","agentArtifactsJson",
    "startedAt","endedAt","createdAt","updatedAt","priority"
FROM "Job";

DROP TABLE "Job";

ALTER TABLE "Job_rebuild" RENAME TO "Job";

CREATE INDEX "Job_userId_status_idx" ON "Job"("userId", "status");
CREATE INDEX "Job_userId_workflowStage_idx" ON "Job"("userId", "workflowStage");
CREATE INDEX "Job_externalId_idx" ON "Job"("externalId");

ALTER TABLE "AgentRun" DROP COLUMN "planId";

DROP TABLE "AnalysisPlan";

CREATE TRIGGER "RuntimeFundingOrigin_binding" BEFORE INSERT ON RuntimeFundingOrigin WHEN NOT EXISTS(SELECT 1 FROM AgentRun r WHERE r.id=NEW.runId AND r.userId=NEW.userId AND r.projectId=NEW.projectId AND r.billingJobId IS NULL AND r.status='waiting_for_approval' AND r.startedAt IS NULL AND r.cancelRequestedAt IS NULL AND r.workerLeaseToken IS NULL AND r.attempt=0) OR NEW.jobId<>('ar_'||NEW.runId) OR EXISTS(SELECT 1 FROM Job WHERE id=NEW.jobId) OR NOT EXISTS(SELECT 1 FROM RuntimeFundingEpoch WHERE epochId=NEW.epochId) BEGIN SELECT RAISE(ABORT,'funding_origin_binding'); END;

COMMIT;

PRAGMA foreign_keys=ON;
