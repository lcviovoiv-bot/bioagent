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

-- WP7-f ScheduledTask lease (nullable; legacy rows have no lease).
-- A nullable column cannot use ADD COLUMN ... NOT NULL DEFAULT, so the form is
-- a bare type: existing rows stay NULL, which the claim predicate treats as
-- "not leased". Prisma stores SQLite DateTime as an integer, so DATETIME is
-- affinity-compatible with the Prisma client.
-- column ScheduledTask.leaseToken
ALTER TABLE "ScheduledTask" ADD COLUMN "leaseToken" TEXT;

-- column ScheduledTask.leaseUntil
ALTER TABLE "ScheduledTask" ADD COLUMN "leaseUntil" DATETIME;
