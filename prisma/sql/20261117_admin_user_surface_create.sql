-- 20261117 — 治理面与自助面持久化：新建表（只增不改）
--
-- 13 个资源此前在库里没有落点，其中 8 张是全新表，本文件只建这 8 张；
-- `UserPreference`、`OrganizationInvitation`、`UserTosAcceptance` 在既有库里
-- 已存在，加列走同目录的 `20261117_admin_user_surface_additive.sql`
-- （列迁移先于本文件执行）。
--
-- 上游 `/v2/users/me/memory` 与 `/v2/users/me/external-api-keys` 不在这里：
-- 本仓已有等价的 `UserMemory`（raw SQL 单条文本）与 `ApiKey`（settings 面），
-- 再建一张同名概念的平行表会分裂真实数据。
-- 全部为新增对象，不改既有表结构，因此可安全地在既有库上执行。
--
-- ⚠️ 与仓库里其它 *_20261xxx.sql 不同：这些表**没有**加不可变触发器。
--   原因是它们承载的是可编辑的业务文档（配置、草稿、偏好），不是签名收据或账本。
--   需要幂等的地方由应用层的事务 + CAS 保证（邀请码 usedCount、TOS 版本唯一、
--   邀请 token 唯一），不靠 DDL 级不可变。
--
-- 执行顺序：先建父表（无外键依赖），唯一索引与表同时创建。
-- 回滚：全部是新增对象，DROP TABLE 即可；不涉及既有数据。

BEGIN;

-- 更新日志条目 ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "ChangelogEntry" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "slug" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "summary" TEXT NOT NULL DEFAULT '',
  "bodyMarkdown" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'draft',
  "version" TEXT NOT NULL DEFAULT '',
  "assetsJson" TEXT NOT NULL DEFAULT '[]',
  "publishedAt" DATETIME,
  "createdByAdminId" TEXT NOT NULL DEFAULT '',
  "updatedByAdminId" TEXT NOT NULL DEFAULT '',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "ChangelogEntry_slug_key" ON "ChangelogEntry"("slug");
CREATE INDEX IF NOT EXISTS "ChangelogEntry_status_publishedAt_idx" ON "ChangelogEntry"("status", "publishedAt");

-- 更新日志导入作业 ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "ChangelogImport" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "sourceKind" TEXT NOT NULL,
  "sourceRef" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'pending',
  "importedCount" INTEGER NOT NULL DEFAULT 0,
  "skippedCount" INTEGER NOT NULL DEFAULT 0,
  "error" TEXT NOT NULL DEFAULT '',
  "adminUserId" TEXT NOT NULL DEFAULT '',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "finishedAt" DATETIME
);
CREATE INDEX IF NOT EXISTS "ChangelogImport_status_createdAt_idx" ON "ChangelogImport"("status", "createdAt");

-- 技能发布申请 ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "SkillPublicationRequest" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "skillId" TEXT NOT NULL,
  "requestedByUserId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "note" TEXT NOT NULL DEFAULT '',
  "decisionNote" TEXT NOT NULL DEFAULT '',
  "decidedByAdminId" TEXT NOT NULL DEFAULT '',
  "decidedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "SkillPublicationRequest_skillId_requestedByUserId_status_key"
  ON "SkillPublicationRequest"("skillId", "requestedByUserId", "status");
CREATE INDEX IF NOT EXISTS "SkillPublicationRequest_status_createdAt_idx" ON "SkillPublicationRequest"("status", "createdAt");

-- 用户个性化资料 --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "UserPersonalization" (
  "userId" TEXT NOT NULL PRIMARY KEY,
  "displayName" TEXT NOT NULL DEFAULT '',
  "jobTitle" TEXT NOT NULL DEFAULT '',
  "researchArea" TEXT NOT NULL DEFAULT '',
  "customInstructions" TEXT NOT NULL DEFAULT '',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);

-- 引导进度 --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "UserOnboarding" (
  "userId" TEXT NOT NULL PRIMARY KEY,
  "step" TEXT NOT NULL DEFAULT 'welcome',
  "completedStepsJson" TEXT NOT NULL DEFAULT '[]',
  "dismissedAt" DATETIME,
  "completedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);

-- 邮箱改绑（只存 token 哈希） -------------------------------------------------
CREATE TABLE IF NOT EXISTS "UserEmailChange" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "newEmail" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "expiresAt" DATETIME NOT NULL,
  "confirmedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "UserEmailChange_tokenHash_key" ON "UserEmailChange"("tokenHash");
CREATE INDEX IF NOT EXISTS "UserEmailChange_userId_status_idx" ON "UserEmailChange"("userId", "status");

-- 邀请码与兑换记录 ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS "InvitationCode" (
  "code" TEXT NOT NULL PRIMARY KEY,
  "createdByUserId" TEXT NOT NULL DEFAULT '',
  "maxUses" INTEGER NOT NULL DEFAULT 1,
  "usedCount" INTEGER NOT NULL DEFAULT 0,
  "expiresAt" DATETIME,
  "revokedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "InvitationCodeRedemption" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "redeemedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "InvitationCodeRedemption_code_userId_key" ON "InvitationCodeRedemption"("code", "userId");
CREATE INDEX IF NOT EXISTS "InvitationCodeRedemption_userId_redeemedAt_idx" ON "InvitationCodeRedemption"("userId", "redeemedAt");

-- 既有表上的新索引：列由 20261117_admin_user_surface_additive.sql 加（先执行）。
CREATE INDEX IF NOT EXISTS "User_email_idx" ON "User"("email");
CREATE INDEX IF NOT EXISTS "OrganizationInvitation_email_status_idx" ON "OrganizationInvitation"("email", "status");

COMMIT;
