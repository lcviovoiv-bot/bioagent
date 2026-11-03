-- Explicit operator installation only; no automatic migration.
CREATE TABLE A1ClosingSeal (
 runId TEXT NOT NULL PRIMARY KEY, sealId TEXT NOT NULL UNIQUE,
 bindingJson TEXT NOT NULL, reason TEXT NOT NULL CHECK(reason IN ('guardian_stop','authority_lost','reconcile_required')),
 inventoryJson TEXT NOT NULL, inventoryDigest TEXT NOT NULL CHECK(length(inventoryDigest)=64 AND inventoryDigest NOT GLOB '*[^0-9a-f]*'),
 sealedAtMs BIGINT NOT NULL CHECK(typeof(sealedAtMs)='integer' AND sealedAtMs BETWEEN 0 AND 9007199254740991),
 protocol TEXT NOT NULL CHECK(protocol='a1-run-closing-seal-v1')
);
CREATE TRIGGER A1ClosingSeal_no_update BEFORE UPDATE ON A1ClosingSeal BEGIN SELECT RAISE(ABORT,'closing_seal_immutable'); END;
CREATE TRIGGER A1ClosingSeal_no_delete BEFORE DELETE ON A1ClosingSeal BEGIN SELECT RAISE(ABORT,'closing_seal_immutable'); END;
CREATE TRIGGER A1ClosingSeal_no_replace BEFORE INSERT ON A1ClosingSeal WHEN EXISTS(SELECT 1 FROM A1ClosingSeal WHERE runId=NEW.runId OR sealId=NEW.sealId) BEGIN SELECT RAISE(ABORT,'closing_seal_immutable'); END;
