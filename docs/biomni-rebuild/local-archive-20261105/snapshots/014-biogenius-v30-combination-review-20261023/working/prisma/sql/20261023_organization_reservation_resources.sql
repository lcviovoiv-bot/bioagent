-- WB-03R 2026-10-23: first-reserve resource snapshot for OrganizationUsageReservation.
--
-- Idempotent, additive-only, transactional. Executed exclusively through
-- scripts/apply-biomni-schema.py (never `prisma db push`, which cannot enforce
-- the immutability triggers below and would silently rewrite history).
--
-- Semantics:
--   * `cpus`/`memMb` are the FIRST reserve's snapshot. Rows created before this
--     migration keep NULL forever: history is unknown and must never be
--     fabricated from the mutable Job row.
--   * Every INSERT after this migration must carry legal resources
--     (cpus >= 1, memMb >= 1); NULL is therefore reserved for pre-migration rows.
--   * UPDATE may only change the close-policy fields (status, consumedFen,
--     closedAt). Identity, window, amount and snapshot columns abort.
--   * INSERT OR REPLACE over an existing id/jobId aborts (the UPDATE trigger
--     does not fire on REPLACE; this trigger closes that hole).

ALTER TABLE "OrganizationUsageReservation" ADD COLUMN "cpus" INTEGER;

ALTER TABLE "OrganizationUsageReservation" ADD COLUMN "memMb" INTEGER;

CREATE TRIGGER IF NOT EXISTS "OrganizationUsageReservation_snapshot_required"
BEFORE INSERT ON "OrganizationUsageReservation"
WHEN typeof(NEW."cpus") <> 'integer'
  OR NEW."cpus" < 1
  OR NEW."cpus" > 9007199254740991
  OR typeof(NEW."memMb") <> 'integer'
  OR NEW."memMb" < 1
  OR NEW."memMb" > 9007199254740991
BEGIN
  SELECT RAISE(ABORT, 'organization_reservation_snapshot_required');
END;

CREATE TRIGGER IF NOT EXISTS "OrganizationUsageReservation_immutable_identity_snapshot"
BEFORE UPDATE ON "OrganizationUsageReservation"
WHEN NEW."id" IS NOT OLD."id"
  OR NEW."organizationId" IS NOT OLD."organizationId"
  OR NEW."userId" IS NOT OLD."userId"
  OR NEW."jobId" IS NOT OLD."jobId"
  OR NEW."windowKey" IS NOT OLD."windowKey"
  OR NEW."timezone" IS NOT OLD."timezone"
  OR NEW."reservedFen" IS NOT OLD."reservedFen"
  OR NEW."cpus" IS NOT OLD."cpus"
  OR NEW."memMb" IS NOT OLD."memMb"
  OR NEW."createdAt" IS NOT OLD."createdAt"
BEGIN
  SELECT RAISE(ABORT, 'organization_reservation_immutable');
END;

CREATE TRIGGER IF NOT EXISTS "OrganizationUsageReservation_no_replace"
BEFORE INSERT ON "OrganizationUsageReservation"
WHEN EXISTS (
  SELECT 1 FROM "OrganizationUsageReservation"
  WHERE "id" = NEW."id" OR "jobId" = NEW."jobId"
)
BEGIN
  SELECT RAISE(ABORT, 'organization_reservation_key_conflict');
END;
