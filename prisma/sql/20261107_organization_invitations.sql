-- Team invitations (settings → 团队 → 邀请成员).
-- Additive migration: no existing table or index is modified.
CREATE TABLE IF NOT EXISTS "OrganizationInvitation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "inviteePhone" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "tokenHash" TEXT NOT NULL,
    "invitedByUserId" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "acceptedByUserId" TEXT,
    "acceptedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationInvitation_tokenHash_key" ON "OrganizationInvitation"("tokenHash");
CREATE INDEX IF NOT EXISTS "OrganizationInvitation_organizationId_status_createdAt_idx" ON "OrganizationInvitation"("organizationId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "OrganizationInvitation_inviteePhone_status_idx" ON "OrganizationInvitation"("inviteePhone", "status");
-- One live invitation per phone per organization. Revoked/accepted rows keep history.
CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationInvitation_pending_org_phone_key" ON "OrganizationInvitation"("organizationId", "inviteePhone") WHERE "status" = 'pending';
