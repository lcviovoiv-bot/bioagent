-- 20261121 技能目录表（新建，不触碰既有表）。
-- 与 prisma/schema.prisma 的 `model Skill` 保持一致，使 `prisma db push` 成为 no-op。
-- 生产若跑在 BIOMNI_SKIP_DB_PUSH=1 的自定义迁移模式，由
-- `ensure-sqlite-additive.sh` 的 create 模式执行本文件（幂等）。
CREATE TABLE IF NOT EXISTS "Skill" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "scope" TEXT NOT NULL DEFAULT 'official',
  "ownerUserId" TEXT NOT NULL DEFAULT '',
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "category" TEXT NOT NULL DEFAULT 'General',
  "description" TEXT NOT NULL DEFAULT '',
  "body" TEXT NOT NULL DEFAULT '',
  "filesJson" TEXT NOT NULL DEFAULT '[]',
  "aliasOf" TEXT NOT NULL DEFAULT '',
  "sourceUrl" TEXT NOT NULL DEFAULT '',
  "version" TEXT NOT NULL DEFAULT '',
  "enabled" BOOLEAN NOT NULL DEFAULT 1,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS "Skill_scope_slug_key" ON "Skill"("scope", "slug");
CREATE UNIQUE INDEX IF NOT EXISTS "Skill_ownerUserId_slug_key" ON "Skill"("ownerUserId", "slug");
CREATE INDEX IF NOT EXISTS "Skill_scope_category_idx" ON "Skill"("scope", "category");

-- 结果区按 relPath 取一行的查询在高频路径上（每个任务挂载都会走一次）。
CREATE INDEX IF NOT EXISTS "ProjectFile_projectId_relPath_idx" ON "ProjectFile"("projectId", "relPath");
