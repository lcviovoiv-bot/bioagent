-- 20261117 — 治理面与自助面：既有表加列（只增不改）
--
-- `UserPreference` 与 `OrganizationInvitation` 在既有库里已经存在，新建的治理面/
-- 自助面端点需要它们多几列。整表重建会丢既有行，所以只 ADD COLUMN。
-- 每条 ALTER 前的 `-- column Table.column` 是 deploy/tencent-cloud/ensure-sqlite-additive.sh
-- 的解析标记（它只认白名单里的几种语句形态）。
--
-- 语义说明：
--   - `surfaceTheme` 是**新列**，不是复用既有的 `theme`。既有 `theme` 由
--     src/lib/settings/personalization.ts 定义为 classic|modern（工作区风格），
--     自助面对齐上游 v2 的是 light|dark|system（亮暗主题），同名不同值域会互相
--     污染，所以分开两列。
--   - `version` 用 0 起算：应用层写入时是 `(existing?.version ?? 0) + 1`，
--     首行由 create 显式带 version=1，default 只影响「没有行」的读路径。

-- column UserPreference.locale
ALTER TABLE "UserPreference" ADD COLUMN "locale" TEXT NOT NULL DEFAULT 'zh-CN';
-- column UserPreference.timezone
ALTER TABLE "UserPreference" ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Asia/Shanghai';
-- column UserPreference.surfaceTheme
ALTER TABLE "UserPreference" ADD COLUMN "surfaceTheme" TEXT NOT NULL DEFAULT 'system';
-- column UserPreference.autoMode
ALTER TABLE "UserPreference" ADD COLUMN "autoMode" BOOLEAN NOT NULL DEFAULT 0;
-- column UserPreference.defaultOrgId
ALTER TABLE "UserPreference" ADD COLUMN "defaultOrgId" TEXT NOT NULL DEFAULT '';
-- column UserPreference.notificationsJson
ALTER TABLE "UserPreference" ADD COLUMN "notificationsJson" TEXT NOT NULL DEFAULT '{}';
-- column UserPreference.version
ALTER TABLE "UserPreference" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 0;

-- column OrganizationInvitation.email
ALTER TABLE "OrganizationInvitation" ADD COLUMN "email" TEXT NOT NULL DEFAULT '';

-- column UserTosAcceptance.ip
ALTER TABLE "UserTosAcceptance" ADD COLUMN "ip" TEXT NOT NULL DEFAULT '';
