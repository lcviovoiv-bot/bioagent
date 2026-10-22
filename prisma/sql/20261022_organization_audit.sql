-- Actor snapshots deliberately do not reference AdminUser or mutable memberships.
CREATE TABLE IF NOT EXISTS "OrganizationAuditEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "actorKind" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    "payloadHash" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationAuditEvent_organizationId_eventKey_key" ON "OrganizationAuditEvent"("organizationId", "eventKey");
CREATE INDEX IF NOT EXISTS "OrganizationAuditEvent_organizationId_createdAt_id_idx" ON "OrganizationAuditEvent"("organizationId", "createdAt", "id");
CREATE INDEX IF NOT EXISTS "OrganizationAuditEvent_actorId_createdAt_idx" ON "OrganizationAuditEvent"("actorId", "createdAt");
CREATE TRIGGER IF NOT EXISTS "OrganizationAuditEvent_no_update" BEFORE UPDATE ON "OrganizationAuditEvent"
BEGIN
    SELECT RAISE(ABORT, 'organization_audit_append_only');
END;
CREATE TRIGGER IF NOT EXISTS "OrganizationAuditEvent_no_delete" BEFORE DELETE ON "OrganizationAuditEvent"
BEGIN
    SELECT RAISE(ABORT, 'organization_audit_append_only');
END;
-- Block REPLACE even when SQLite recursive_triggers is off (its default).
CREATE TRIGGER IF NOT EXISTS "OrganizationAuditEvent_no_replace" BEFORE INSERT ON "OrganizationAuditEvent"
WHEN EXISTS (SELECT 1 FROM "OrganizationAuditEvent" WHERE "id" = NEW."id" OR ("organizationId" = NEW."organizationId" AND "eventKey" = NEW."eventKey"))
BEGIN
    SELECT RAISE(ABORT, 'organization_audit_key_conflict');
END;
