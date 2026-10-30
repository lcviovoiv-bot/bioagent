-- Additive only. Apply through the deployment migration process before pointing
-- the A1 dispatch gate at the stored receipt table.
CREATE TABLE IF NOT EXISTS "AgentModelRegistrationReceipt" (
  "receiptId" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "revisionId" TEXT NOT NULL,
  "policyHash" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "configVersion" INTEGER NOT NULL,
  "receiptToken" TEXT NOT NULL,
  "payloadJson" TEXT NOT NULL,
  "issuedAt" DATETIME NOT NULL,
  "validUntil" DATETIME NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'issued',
  "consumedAt" DATETIME,
  "workerLeaseToken" TEXT,
  "reservedUntil" DATETIME,
  "revokedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "AgentModelRegistrationReceipt_runId_status_idx" ON "AgentModelRegistrationReceipt"("runId", "status");
CREATE INDEX IF NOT EXISTS "AgentModelRegistrationReceipt_status_reservedUntil_idx" ON "AgentModelRegistrationReceipt"("status", "reservedUntil");
-- Identity may never be rewritten after insert: a receipt that could change its
-- run, revision, policy or token would authorise a different dispatch. Status,
-- lease and revocation columns stay mutable so consumption and withdrawal work.
CREATE TRIGGER IF NOT EXISTS "AgentModelRegistrationReceipt_identity_immutable" BEFORE UPDATE ON "AgentModelRegistrationReceipt"
WHEN NEW."receiptId" <> OLD."receiptId"
  OR NEW."runId" <> OLD."runId"
  OR NEW."revisionId" <> OLD."revisionId"
  OR NEW."policyHash" <> OLD."policyHash"
  OR NEW."receiptToken" <> OLD."receiptToken"
  OR NEW."payloadJson" <> OLD."payloadJson"
BEGIN SELECT RAISE(ABORT, 'a1_registration_receipt_immutable'); END;
