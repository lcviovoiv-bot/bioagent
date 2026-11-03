-- Immutable model-request metadata only; not financial evidence.
CREATE TABLE IF NOT EXISTS A1ModelRequestAdmission (
 dispatchId TEXT NOT NULL, sequence BIGINT NOT NULL CHECK(typeof(sequence)='integer' AND sequence BETWEEN 1 AND 9007199254740991),
 requestId TEXT NOT NULL UNIQUE CHECK(length(requestId)=64 AND requestId NOT GLOB '*[^0-9a-f]*'), operationId TEXT NOT NULL UNIQUE CHECK(length(operationId)=64 AND operationId NOT GLOB '*[^0-9a-f]*'), identityDigest TEXT NOT NULL UNIQUE CHECK(length(identityDigest)=64 AND identityDigest NOT GLOB '*[^0-9a-f]*'),
 identityJson TEXT NOT NULL, allocationProofId TEXT NOT NULL UNIQUE CHECK(length(allocationProofId)=64 AND allocationProofId NOT GLOB '*[^0-9a-f]*'), allocationProofToken TEXT NOT NULL CHECK(length(CAST(allocationProofToken AS BLOB)) BETWEEN 1 AND 16384),
 admittedAtMs BIGINT NOT NULL CHECK(typeof(admittedAtMs)='integer' AND admittedAtMs BETWEEN 0 AND 9007199254740991),
 deadlineMs BIGINT NOT NULL CHECK(typeof(deadlineMs)='integer' AND deadlineMs>admittedAtMs AND deadlineMs<=9007199254740991 AND deadlineMs-admittedAtMs<=2000),
 PRIMARY KEY(dispatchId,sequence)
);
CREATE TABLE IF NOT EXISTS A1ModelRequestObservation (
 proofId TEXT NOT NULL PRIMARY KEY CHECK(length(proofId)=64 AND proofId NOT GLOB '*[^0-9a-f]*'), proofToken TEXT NOT NULL CHECK(length(CAST(proofToken AS BLOB)) BETWEEN 1 AND 16384), dispatchId TEXT NOT NULL, sequence BIGINT NOT NULL,
 identityDigest TEXT NOT NULL CHECK(length(identityDigest)=64 AND identityDigest NOT GLOB '*[^0-9a-f]*'), variant TEXT NOT NULL CHECK(variant IN ('settled','reserved_unknown','commit_unknown','proven_absent')),
 ledgerProjectionDigest TEXT CHECK(ledgerProjectionDigest IS NULL OR (length(ledgerProjectionDigest)=64 AND ledgerProjectionDigest NOT GLOB '*[^0-9a-f]*')), responseSha256 TEXT CHECK(responseSha256 IS NULL OR (length(responseSha256)=64 AND responseSha256 NOT GLOB '*[^0-9a-f]*')), deliveryProofId TEXT CHECK(deliveryProofId IS NULL OR (length(deliveryProofId)=64 AND deliveryProofId NOT GLOB '*[^0-9a-f]*')),
 observedAtMs BIGINT NOT NULL CHECK(typeof(observedAtMs)='integer' AND observedAtMs BETWEEN 0 AND 9007199254740991),
 CHECK((variant='settled' AND ledgerProjectionDigest IS NOT NULL AND responseSha256 IS NOT NULL) OR
       (variant='reserved_unknown' AND ledgerProjectionDigest IS NOT NULL AND responseSha256 IS NULL AND deliveryProofId IS NULL) OR
       (variant='commit_unknown' AND ledgerProjectionDigest IS NULL AND responseSha256 IS NULL AND deliveryProofId IS NULL) OR
       (variant='proven_absent' AND ledgerProjectionDigest IS NOT NULL AND responseSha256 IS NULL AND deliveryProofId IS NULL))
);
CREATE TABLE IF NOT EXISTS A1ModelRequestQuarantine (
 dispatchId TEXT NOT NULL PRIMARY KEY, proofId TEXT NOT NULL UNIQUE CHECK(length(proofId)=64 AND proofId NOT GLOB '*[^0-9a-f]*'), quarantineDigest TEXT NOT NULL CHECK(length(quarantineDigest)=64 AND quarantineDigest NOT GLOB '*[^0-9a-f]*'), reason TEXT NOT NULL CHECK(reason IN ('admission_reconcile','reservation_unresolved','provider_send_unknown','finalize_readback_pending','known_reservation_lost','delivery_oversize','delivery_lost','delivery_ack_unknown','proven_absent','integrity_failure','stopped')),
 quarantinedAtMs BIGINT NOT NULL CHECK(typeof(quarantinedAtMs)='integer' AND quarantinedAtMs BETWEEN 0 AND 9007199254740991)
);
CREATE TRIGGER IF NOT EXISTS A1ModelRequestAdmission_no_update BEFORE UPDATE ON A1ModelRequestAdmission BEGIN SELECT RAISE(ABORT,'model_request_immutable'); END;
CREATE TRIGGER IF NOT EXISTS A1ModelRequestAdmission_no_delete BEFORE DELETE ON A1ModelRequestAdmission BEGIN SELECT RAISE(ABORT,'model_request_immutable'); END;
CREATE TRIGGER IF NOT EXISTS A1ModelRequestObservation_no_update BEFORE UPDATE ON A1ModelRequestObservation BEGIN SELECT RAISE(ABORT,'model_request_immutable'); END;
CREATE TRIGGER IF NOT EXISTS A1ModelRequestObservation_no_delete BEFORE DELETE ON A1ModelRequestObservation BEGIN SELECT RAISE(ABORT,'model_request_immutable'); END;
CREATE TRIGGER IF NOT EXISTS A1ModelRequestQuarantine_no_update BEFORE UPDATE ON A1ModelRequestQuarantine BEGIN SELECT RAISE(ABORT,'model_request_immutable'); END;
CREATE TRIGGER IF NOT EXISTS A1ModelRequestQuarantine_no_delete BEFORE DELETE ON A1ModelRequestQuarantine BEGIN SELECT RAISE(ABORT,'model_request_immutable'); END;
CREATE TRIGGER IF NOT EXISTS A1ModelRequestAdmission_no_replace BEFORE INSERT ON A1ModelRequestAdmission WHEN EXISTS(SELECT 1 FROM A1ModelRequestAdmission WHERE (dispatchId=NEW.dispatchId AND sequence=NEW.sequence) OR requestId=NEW.requestId OR operationId=NEW.operationId OR identityDigest=NEW.identityDigest OR allocationProofId=NEW.allocationProofId OR rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'model_request_immutable'); END;
CREATE TRIGGER IF NOT EXISTS A1ModelRequestObservation_no_replace BEFORE INSERT ON A1ModelRequestObservation WHEN EXISTS(SELECT 1 FROM A1ModelRequestObservation WHERE proofId=NEW.proofId OR rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'model_request_immutable'); END;
CREATE TRIGGER IF NOT EXISTS A1ModelRequestObservation_binding BEFORE INSERT ON A1ModelRequestObservation WHEN NOT EXISTS(SELECT 1 FROM A1ModelRequestAdmission WHERE dispatchId=NEW.dispatchId AND sequence=NEW.sequence AND identityDigest=NEW.identityDigest) BEGIN SELECT RAISE(ABORT,'model_request_binding_invalid'); END;
CREATE TRIGGER IF NOT EXISTS A1ModelRequestQuarantine_no_replace BEFORE INSERT ON A1ModelRequestQuarantine WHEN EXISTS(SELECT 1 FROM A1ModelRequestQuarantine WHERE dispatchId=NEW.dispatchId OR proofId=NEW.proofId OR rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'model_request_immutable'); END;
CREATE TRIGGER IF NOT EXISTS A1ModelRequestQuarantine_binding BEFORE INSERT ON A1ModelRequestQuarantine WHEN NOT EXISTS(SELECT 1 FROM A1ModelRequestObservation WHERE dispatchId=NEW.dispatchId AND proofId=NEW.proofId ) BEGIN SELECT RAISE(ABORT,'model_request_binding_invalid'); END;
CREATE TRIGGER IF NOT EXISTS A1ModelRequestAdmission_no_quarantine BEFORE INSERT ON A1ModelRequestAdmission WHEN EXISTS(SELECT 1 FROM A1ModelRequestQuarantine WHERE dispatchId=NEW.dispatchId) BEGIN SELECT RAISE(ABORT,'model_request_quarantined'); END;
