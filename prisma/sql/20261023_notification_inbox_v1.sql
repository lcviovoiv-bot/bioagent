-- WB3A (20261023): minimal in-app notification inbox, additive only.
-- Layout mirrors the Prisma models NotificationTemplate / NotificationDelivery
-- (schema.prisma) so `prisma db push` and this additive applier converge on the
-- same columns. No FK to mutable identity tables; channel stays 'in_app' and
-- status 'recorded' — nothing here claims email/SMS delivery.
CREATE TABLE IF NOT EXISTS "NotificationTemplate" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "NotificationTemplate_key_key" ON "NotificationTemplate"("key");
CREATE TABLE IF NOT EXISTS "NotificationDelivery" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "templateId" TEXT,
    "recipientUserId" TEXT NOT NULL,
    "organizationId" TEXT,
    "eventKey" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'in_app',
    "status" TEXT NOT NULL DEFAULT 'recorded',
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" DATETIME,
    CHECK ("channel" = 'in_app'),
    CHECK ("status" = 'recorded')
);
CREATE UNIQUE INDEX IF NOT EXISTS "NotificationDelivery_recipientUserId_eventKey_key" ON "NotificationDelivery"("recipientUserId", "eventKey");
CREATE INDEX IF NOT EXISTS "NotificationDelivery_recipientUserId_createdAt_id_idx" ON "NotificationDelivery"("recipientUserId", "createdAt", "id");
