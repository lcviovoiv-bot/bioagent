-- Additive only. Apply through the deployment migration process before enabling A1.
CREATE TABLE IF NOT EXISTS "AgentModelApproval" (
  "runId" TEXT NOT NULL PRIMARY KEY,
  "revisionId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "userId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "inputHash" TEXT NOT NULL,
  "configVersion" INTEGER NOT NULL,
  "configHash" TEXT NOT NULL,
  "policyJson" TEXT NOT NULL,
  "policyHash" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "AgentModelApproval_revisionId_key" ON "AgentModelApproval"("revisionId");
CREATE TRIGGER IF NOT EXISTS "AgentModelApproval_no_replace" BEFORE INSERT ON "AgentModelApproval"
WHEN EXISTS (SELECT 1 FROM "AgentModelApproval" WHERE "runId" = NEW."runId" OR "revisionId" = NEW."revisionId")
BEGIN SELECT RAISE(ABORT, 'a1_model_approval_immutable'); END;
CREATE TRIGGER IF NOT EXISTS "AgentModelApproval_no_update" BEFORE UPDATE ON "AgentModelApproval"
BEGIN SELECT RAISE(ABORT, 'a1_model_approval_immutable'); END;
CREATE TRIGGER IF NOT EXISTS "AgentModelApproval_no_delete" BEFORE DELETE ON "AgentModelApproval"
BEGIN SELECT RAISE(ABORT, 'a1_model_approval_immutable'); END;
