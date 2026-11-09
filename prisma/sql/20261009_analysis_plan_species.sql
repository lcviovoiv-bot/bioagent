-- Additive SQLite columns for production databases that predate AnalysisPlan.species.
-- The same text is checked against ADDITIVE_SQLITE_SQL in src/lib/sqlite-additive.ts.
--
-- Apply with deploy/tencent-cloud/ensure-sqlite-additive.sh (idempotent).
-- Do not apply this with: prisma db push --accept-data-loss
--
-- ALTER TABLE ADD COLUMN with a constant DEFAULT does not rewrite existing rows.
-- Legacy rows read as ''. The organism copy in paramsJson is left unchanged.

-- column AnalysisPlan.species
ALTER TABLE "AnalysisPlan" ADD COLUMN "species" TEXT NOT NULL DEFAULT '';

-- column AnalysisPlan.genomeBuild
ALTER TABLE "AnalysisPlan" ADD COLUMN "genomeBuild" TEXT NOT NULL DEFAULT '';

-- column Project.species
ALTER TABLE "Project" ADD COLUMN "species" TEXT NOT NULL DEFAULT '';

-- column Project.genomeBuild
ALTER TABLE "Project" ADD COLUMN "genomeBuild" TEXT NOT NULL DEFAULT '';

-- column Message.aiDisclosure
ALTER TABLE "Message" ADD COLUMN "aiDisclosure" TEXT NOT NULL DEFAULT '';

-- column Project.description
ALTER TABLE "Project" ADD COLUMN "description" TEXT NOT NULL DEFAULT '';
