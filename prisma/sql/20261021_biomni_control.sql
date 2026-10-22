-- Additive platform configuration, organization and admission quota tables.
CREATE TABLE IF NOT EXISTS "PlatformConfig" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "namespace" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "valueJson" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedByAdminId" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS "PlatformConfigChange" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "namespace" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "beforeJson" TEXT NOT NULL,
    "afterJson" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "adminUserId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "Organization" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "OrganizationMember" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "OrganizationEntitlement" (
    "organizationId" TEXT NOT NULL PRIMARY KEY,
    "version" INTEGER NOT NULL DEFAULT 1,
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Shanghai',
    "dailyLimitFen" INTEGER,
    "maxConcurrent" INTEGER NOT NULL DEFAULT 2,
    "maxCpuCores" INTEGER NOT NULL DEFAULT 8,
    "maxMemoryMb" INTEGER NOT NULL DEFAULT 32768,
    "updatedAt" DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS "OrganizationUsageWindow" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "windowKey" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "reservedFen" INTEGER NOT NULL DEFAULT 0,
    "consumedFen" INTEGER NOT NULL DEFAULT 0,
    "activeCount" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS "OrganizationUsageReservation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "windowKey" TEXT NOT NULL,
    "timezone" TEXT NOT NULL,
    "reservedFen" INTEGER NOT NULL,
    "consumedFen" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'reserved',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" DATETIME
);

CREATE UNIQUE INDEX IF NOT EXISTS "PlatformConfig_namespace_key_key" ON "PlatformConfig"("namespace", "key");

CREATE UNIQUE INDEX IF NOT EXISTS "PlatformConfigChange_requestId_key" ON "PlatformConfigChange"("requestId");

CREATE INDEX IF NOT EXISTS "PlatformConfigChange_namespace_key_createdAt_idx" ON "PlatformConfigChange"("namespace", "key", "createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "Organization_slug_key" ON "Organization"("slug");

CREATE INDEX IF NOT EXISTS "OrganizationMember_userId_status_idx" ON "OrganizationMember"("userId", "status");

CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationMember_organizationId_userId_key" ON "OrganizationMember"("organizationId", "userId");

CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationUsageWindow_organizationId_windowKey_key" ON "OrganizationUsageWindow"("organizationId", "windowKey");

CREATE UNIQUE INDEX IF NOT EXISTS "OrganizationUsageReservation_jobId_key" ON "OrganizationUsageReservation"("jobId");

CREATE INDEX IF NOT EXISTS "OrganizationUsageReservation_organizationId_windowKey_status_idx" ON "OrganizationUsageReservation"("organizationId", "windowKey", "status");
