-- A08 UserPreference.swarmModeTried additive column (applied idempotently by ensure-sqlite-additive.sh)
-- column UserPreference.swarmModeTried
ALTER TABLE "UserPreference" ADD COLUMN "swarmModeTried" BOOLEAN NOT NULL DEFAULT 0;
