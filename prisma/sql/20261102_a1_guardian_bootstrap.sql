CREATE TABLE A1GuardianBootstrap (
 dispatchId TEXT PRIMARY KEY NOT NULL,
 guardianGeneration TEXT NOT NULL CHECK(length(guardianGeneration)=64 AND guardianGeneration NOT GLOB '*[^0-9a-f]*'),
 storageGeneration TEXT NOT NULL UNIQUE CHECK(length(storageGeneration)=64 AND storageGeneration NOT GLOB '*[^0-9a-f]*'),
 executionId TEXT NOT NULL, instance TEXT NOT NULL, startNonce TEXT NOT NULL,
 epoch BIGINT NOT NULL CHECK(typeof(epoch)='integer' AND epoch BETWEEN 1 AND 9007199254740991),
 requestDigest TEXT NOT NULL,
 createdAtMs BIGINT NOT NULL CHECK(typeof(createdAtMs)='integer' AND createdAtMs BETWEEN 0 AND 9007199254740991)
);
CREATE TRIGGER A1GuardianBootstrap_no_update BEFORE UPDATE ON A1GuardianBootstrap BEGIN SELECT RAISE(ABORT,'guardian_binding_immutable'); END;
CREATE TRIGGER A1GuardianBootstrap_no_delete BEFORE DELETE ON A1GuardianBootstrap BEGIN SELECT RAISE(ABORT,'guardian_binding_immutable'); END;
CREATE TRIGGER A1GuardianBootstrap_no_replace BEFORE INSERT ON A1GuardianBootstrap WHEN EXISTS(SELECT 1 FROM A1GuardianBootstrap WHERE dispatchId=NEW.dispatchId OR storageGeneration=NEW.storageGeneration) BEGIN SELECT RAISE(ABORT,'guardian_binding_immutable'); END;
