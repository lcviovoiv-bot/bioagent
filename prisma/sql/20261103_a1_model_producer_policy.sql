-- Explicit operator migration; no rows or keys are seeded.
BEGIN IMMEDIATE;
CREATE TABLE A1ModelEvidenceProducerPolicy (
 dispatchId TEXT NOT NULL PRIMARY KEY,
 principalId TEXT NOT NULL,
 runId TEXT NOT NULL,
 revisionId TEXT NOT NULL,
 userId TEXT NOT NULL,
 projectId TEXT NOT NULL,
 guardianGeneration TEXT NOT NULL,
 journalInstanceId TEXT NOT NULL,
 storageGeneration TEXT NOT NULL,
 ledgerSchemaId TEXT NOT NULL,
 ledgerInstanceId TEXT NOT NULL,
 kid TEXT NOT NULL,
 deploymentId TEXT NOT NULL,
 signerId TEXT NOT NULL,
 bindingDigest TEXT NOT NULL CHECK(length(bindingDigest)=64 AND bindingDigest NOT GLOB '*[^0-9a-f]*'),
 registrationDigest TEXT NOT NULL CHECK(length(registrationDigest)=64 AND registrationDigest NOT GLOB '*[^0-9a-f]*'),
 spkiSha256 TEXT NOT NULL CHECK(length(spkiSha256)=64 AND spkiSha256 NOT GLOB '*[^0-9a-f]*'),
 contractHash TEXT NOT NULL CHECK(length(contractHash)=64 AND contractHash NOT GLOB '*[^0-9a-f]*'),
 journalSupplementHash TEXT NOT NULL CHECK(length(journalSupplementHash)=64 AND journalSupplementHash NOT GLOB '*[^0-9a-f]*'),
 releaseManifestHash TEXT NOT NULL CHECK(length(releaseManifestHash)=64 AND releaseManifestHash NOT GLOB '*[^0-9a-f]*'),
 protocol TEXT NOT NULL CHECK(protocol='a1-model-evidence-v1'),
 evidenceSchema INTEGER NOT NULL CHECK(typeof(evidenceSchema)='integer' AND evidenceSchema=1),
 status TEXT NOT NULL CHECK(status IN ('active','revoked','disabled'))
);
CREATE TRIGGER A1ModelEvidenceProducerPolicy_no_replace BEFORE INSERT ON A1ModelEvidenceProducerPolicy WHEN EXISTS (SELECT 1 FROM A1ModelEvidenceProducerPolicy WHERE dispatchId=NEW.dispatchId OR rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'model_producer_policy_no_replace'); END;
CREATE TRIGGER A1ModelEvidenceProducerPolicy_immutable BEFORE UPDATE ON A1ModelEvidenceProducerPolicy WHEN NEW.rowid IS NOT OLD.rowid OR NEW.dispatchId IS NOT OLD.dispatchId OR NEW.principalId IS NOT OLD.principalId OR NEW.runId IS NOT OLD.runId OR NEW.revisionId IS NOT OLD.revisionId OR NEW.userId IS NOT OLD.userId OR NEW.projectId IS NOT OLD.projectId OR NEW.guardianGeneration IS NOT OLD.guardianGeneration OR NEW.journalInstanceId IS NOT OLD.journalInstanceId OR NEW.storageGeneration IS NOT OLD.storageGeneration OR NEW.ledgerSchemaId IS NOT OLD.ledgerSchemaId OR NEW.ledgerInstanceId IS NOT OLD.ledgerInstanceId OR NEW.kid IS NOT OLD.kid OR NEW.deploymentId IS NOT OLD.deploymentId OR NEW.signerId IS NOT OLD.signerId OR NEW.bindingDigest IS NOT OLD.bindingDigest OR NEW.registrationDigest IS NOT OLD.registrationDigest OR NEW.spkiSha256 IS NOT OLD.spkiSha256 OR NEW.contractHash IS NOT OLD.contractHash OR NEW.journalSupplementHash IS NOT OLD.journalSupplementHash OR NEW.releaseManifestHash IS NOT OLD.releaseManifestHash OR NEW.protocol IS NOT OLD.protocol OR NEW.evidenceSchema IS NOT OLD.evidenceSchema BEGIN SELECT RAISE(ABORT,'model_producer_policy_immutable'); END;
CREATE TRIGGER A1ModelEvidenceProducerPolicy_status BEFORE UPDATE ON A1ModelEvidenceProducerPolicy WHEN NEW.status IS NOT OLD.status AND NOT (OLD.status='active' AND NEW.status IN ('revoked','disabled')) BEGIN SELECT RAISE(ABORT,'model_producer_policy_status'); END;
CREATE TRIGGER A1ModelEvidenceProducerPolicy_no_delete BEFORE DELETE ON A1ModelEvidenceProducerPolicy BEGIN SELECT RAISE(ABORT,'model_producer_policy_no_delete'); END;
COMMIT;
