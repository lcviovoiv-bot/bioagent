CREATE TABLE IF NOT EXISTS RuntimeExecutionOutcomeDispatchBinding (
 runId TEXT NOT NULL, revisionId TEXT NOT NULL, dispatchId TEXT NOT NULL,
 revision INTEGER NOT NULL CHECK(typeof(revision)='integer' AND revision BETWEEN 1 AND 9007199254740991),
 userId TEXT NOT NULL, projectId TEXT NOT NULL, approvedContentDigest TEXT NOT NULL CHECK(length(approvedContentDigest)=64),
 requestDigest TEXT NOT NULL CHECK(length(requestDigest)=64), deploymentId TEXT NOT NULL, signerId TEXT NOT NULL, kid TEXT NOT NULL,
 keyFingerprint TEXT NOT NULL CHECK(length(keyFingerprint)=64),
 executionId TEXT NOT NULL, instance TEXT NOT NULL, startNonce TEXT NOT NULL,
 epoch INTEGER NOT NULL CHECK(typeof(epoch)='integer' AND epoch BETWEEN 1 AND 9007199254740991),
 PRIMARY KEY(runId,revisionId,dispatchId)
);
CREATE TABLE IF NOT EXISTS RuntimeExecutionOutcomeReceipt (
 runId TEXT NOT NULL, revisionId TEXT NOT NULL, dispatchId TEXT NOT NULL,
 seq INTEGER NOT NULL CHECK(typeof(seq)='integer' AND seq BETWEEN 1 AND 9007199254740991),
 terminalStatus TEXT NOT NULL CHECK(terminalStatus IN ('completed','failed','cancelled')),
 issuedAtMs INTEGER NOT NULL CHECK(typeof(issuedAtMs)='integer' AND issuedAtMs BETWEEN 0 AND 9007199254740991),
 rawToken TEXT NOT NULL, payloadJson TEXT NOT NULL, payloadDigest TEXT NOT NULL CHECK(length(payloadDigest)=64),
 keyFingerprint TEXT NOT NULL CHECK(length(keyFingerprint)=64),
 verifiedAtMs INTEGER NOT NULL CHECK(typeof(verifiedAtMs)='integer' AND verifiedAtMs BETWEEN 0 AND 9007199254740991),
 verification TEXT NOT NULL CHECK(verification='signature_authenticated_v1'),
 PRIMARY KEY(runId,revisionId,dispatchId,seq),
 FOREIGN KEY(runId,revisionId,dispatchId) REFERENCES RuntimeExecutionOutcomeDispatchBinding(runId,revisionId,dispatchId)
);
CREATE TRIGGER IF NOT EXISTS RuntimeExecutionOutcomeDispatchBinding_no_update BEFORE UPDATE ON RuntimeExecutionOutcomeDispatchBinding BEGIN SELECT RAISE(ABORT,'outcome_immutable'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeExecutionOutcomeDispatchBinding_no_delete BEFORE DELETE ON RuntimeExecutionOutcomeDispatchBinding BEGIN SELECT RAISE(ABORT,'outcome_no_delete'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeExecutionOutcomeDispatchBinding_no_replace BEFORE INSERT ON RuntimeExecutionOutcomeDispatchBinding WHEN EXISTS (SELECT 1 FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=NEW.runId AND revisionId=NEW.revisionId AND dispatchId=NEW.dispatchId) BEGIN SELECT RAISE(ABORT,'outcome_no_replace'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeExecutionOutcomeReceipt_no_update BEFORE UPDATE ON RuntimeExecutionOutcomeReceipt BEGIN SELECT RAISE(ABORT,'outcome_immutable'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeExecutionOutcomeReceipt_no_delete BEFORE DELETE ON RuntimeExecutionOutcomeReceipt BEGIN SELECT RAISE(ABORT,'outcome_no_delete'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeExecutionOutcomeReceipt_no_replace BEFORE INSERT ON RuntimeExecutionOutcomeReceipt WHEN EXISTS (SELECT 1 FROM RuntimeExecutionOutcomeReceipt WHERE runId=NEW.runId AND revisionId=NEW.revisionId AND dispatchId=NEW.dispatchId AND seq=NEW.seq) BEGIN SELECT RAISE(ABORT,'outcome_no_replace'); END;
