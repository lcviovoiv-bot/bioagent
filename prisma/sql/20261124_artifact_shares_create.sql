-- 20261124 逐文件分享表（新建，不触碰既有表）。
-- 与 prisma/schema.prisma 的 `ArtifactShare` / `ArtifactShareFile` 保持一致，
-- 使 `prisma db push` 成为 no-op。生产若跑在 BIOMNI_SKIP_DB_PUSH=1 的自定义迁移模式，
-- 由 `ensure-sqlite-additive.sh` 的 create 模式（自动发现 `*_create.sql`）执行，幂等。
--
-- 两条通道并存：会话级分享仍在 ShareLink，本表只承载「逐文件 / 结果集」分享。
CREATE TABLE IF NOT EXISTS "ArtifactShare" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "audience" TEXT NOT NULL DEFAULT 'people',
  "granteeUserIds" TEXT NOT NULL DEFAULT '[]',
  "sharedByUserId" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'available',
  "revokedAt" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "ArtifactShare_sharedByUserId_createdAt_idx" ON "ArtifactShare"("sharedByUserId", "createdAt");
CREATE INDEX IF NOT EXISTS "ArtifactShare_kind_createdAt_idx" ON "ArtifactShare"("kind", "createdAt");

CREATE TABLE IF NOT EXISTS "ArtifactShareFile" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "shareId" TEXT NOT NULL,
  "index" INTEGER NOT NULL,
  "fileId" TEXT NOT NULL,
  CONSTRAINT "ArtifactShareFile_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "ArtifactShare" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "ArtifactShareFile_shareId_index_key" ON "ArtifactShareFile"("shareId", "index");
CREATE INDEX IF NOT EXISTS "ArtifactShareFile_fileId_idx" ON "ArtifactShareFile"("fileId");
