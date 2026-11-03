-- Public-only registry. No seed keys. Apply under approved maintenance writer lock.
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS A1RuntimeOutcomeKey (
 kid TEXT NOT NULL PRIMARY KEY, deploymentId TEXT NOT NULL, signerId TEXT NOT NULL,
 publicKeyPem TEXT NOT NULL, spkiSha256 TEXT NOT NULL UNIQUE CHECK(length(spkiSha256)=64 AND spkiSha256 NOT GLOB '*[^0-9a-f]*'),
 status TEXT NOT NULL CHECK(status IN ('active','retired','revoked','disabled')),
 notBeforeMs BIGINT NOT NULL CHECK(typeof(notBeforeMs)='integer' AND notBeforeMs BETWEEN 0 AND 9007199254740991),
 notAfterMs BIGINT NOT NULL CHECK(typeof(notAfterMs)='integer' AND notAfterMs BETWEEN 1 AND 9007199254740991 AND notAfterMs>notBeforeMs)
);
CREATE TRIGGER A1RuntimeOutcomeKey_no_replace BEFORE INSERT ON A1RuntimeOutcomeKey WHEN EXISTS (SELECT 1 FROM A1RuntimeOutcomeKey WHERE kid=NEW.kid OR spkiSha256=NEW.spkiSha256 OR rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'runtime_outcome_key_no_replace'); END;
CREATE TRIGGER A1RuntimeOutcomeKey_immutable BEFORE UPDATE ON A1RuntimeOutcomeKey WHEN NEW.rowid IS NOT OLD.rowid OR NEW.kid IS NOT OLD.kid OR NEW.deploymentId IS NOT OLD.deploymentId OR NEW.signerId IS NOT OLD.signerId OR NEW.publicKeyPem IS NOT OLD.publicKeyPem OR NEW.spkiSha256 IS NOT OLD.spkiSha256 OR NEW.notBeforeMs IS NOT OLD.notBeforeMs OR NEW.notAfterMs IS NOT OLD.notAfterMs BEGIN SELECT RAISE(ABORT,'runtime_outcome_key_immutable'); END;
CREATE TRIGGER A1RuntimeOutcomeKey_status BEFORE UPDATE ON A1RuntimeOutcomeKey WHEN NEW.status IS NOT OLD.status AND NOT ((OLD.status='active' AND NEW.status IN ('retired','revoked','disabled')) OR (OLD.status='retired' AND NEW.status IN ('revoked','disabled'))) BEGIN SELECT RAISE(ABORT,'runtime_outcome_key_status'); END;
CREATE TRIGGER A1RuntimeOutcomeKey_no_delete BEFORE DELETE ON A1RuntimeOutcomeKey BEGIN SELECT RAISE(ABORT,'runtime_outcome_key_no_delete'); END;
COMMIT;
