-- A08 — 隐私/合规状态表 + 听写偏好（SQLite）
--
-- 与 `prisma/migrations-draft/A08.prisma.snippet` 一一对应。
-- 约定（与 `prisma/sql/` 既有迁移一致）：
--   * 全部 `CREATE ... IF NOT EXISTS`，可重复执行；
--   * FK 内联在 CREATE TABLE 里，不另写 ALTER；
--   * 索引同样 IF NOT EXISTS。
-- 产线执行顺序：先发版（新代码读不到表会走 fallback）**再**跑本文件。

CREATE TABLE IF NOT EXISTS "ChangelogReceipt" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "lastReadAt" DATETIME,
  "dismissedIdsJson" TEXT NOT NULL DEFAULT '[]',
  "syncedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "ChangelogReceipt_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ChangelogReceipt_userId_key" ON "ChangelogReceipt"("userId");

CREATE TABLE IF NOT EXISTS "PrivacyDeletionJob" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "reason" TEXT NOT NULL DEFAULT '',
  "scheduledFor" DATETIME NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "anonymizedJson" TEXT,
  "error" TEXT,
  "completedAt" DATETIME,
  "canceledAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "PrivacyDeletionJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "PrivacyDeletionJob_status_scheduledFor_idx" ON "PrivacyDeletionJob"("status", "scheduledFor");
CREATE INDEX IF NOT EXISTS "PrivacyDeletionJob_userId_idx" ON "PrivacyDeletionJob"("userId");

CREATE TABLE IF NOT EXISTS "PrivacyExportJob" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "tokenHash" TEXT,
  "byteSize" INTEGER,
  "sha256" TEXT,
  "storageKey" TEXT,
  "expiresAt" DATETIME,
  "error" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "PrivacyExportJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "PrivacyExportJob_userId_status_idx" ON "PrivacyExportJob"("userId", "status");
CREATE INDEX IF NOT EXISTS "PrivacyExportJob_expiresAt_idx" ON "PrivacyExportJob"("expiresAt");

CREATE TABLE IF NOT EXISTS "DictationPreference" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "languagesJson" TEXT NOT NULL DEFAULT '["zh-CN","en-US"]',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "DictationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "DictationPreference_userId_key" ON "DictationPreference"("userId");

-- UserPreference 的偏好键：只加一列（ADDITIVE，有默认值，老行读出来即默认值）。
-- `notifications_enabled` 不建列：它是 notificationsJson 三渠道的主开关（映射见
-- src/app/api/users/_lib/preference-extensions.ts），重复存列会出现两个真相来源。
-- UserPreference.swarmModeTried moved to prisma/sql/20261201_a08_user_preference_swarm_additive.sql (ensure-sqlite-additive.sh apply_create_sql only accepts CREATE ... IF NOT EXISTS).
