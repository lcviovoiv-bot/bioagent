CREATE TABLE IF NOT EXISTS RuntimeNeverStartedCancelProof (
 runId TEXT NOT NULL PRIMARY KEY, jobId TEXT NOT NULL, billId TEXT NOT NULL,
 userId TEXT NOT NULL, projectId TEXT NOT NULL, freezeLedgerId TEXT NOT NULL,
 proofJson TEXT NOT NULL, proofDigest TEXT NOT NULL CHECK(length(proofDigest)=64)
);
CREATE TRIGGER IF NOT EXISTS RuntimeNeverStartedCancelProof_no_delete BEFORE DELETE ON RuntimeNeverStartedCancelProof BEGIN SELECT RAISE(ABORT,'never_started_proof_no_delete'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeNeverStartedCancelProof_no_update BEFORE UPDATE ON RuntimeNeverStartedCancelProof BEGIN SELECT RAISE(ABORT,'never_started_proof_immutable'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeNeverStartedCancelProof_no_replace BEFORE INSERT ON RuntimeNeverStartedCancelProof WHEN EXISTS (SELECT 1 FROM RuntimeNeverStartedCancelProof WHERE runId=NEW.runId OR jobId=NEW.jobId OR billId=NEW.billId) BEGIN SELECT RAISE(ABORT,'never_started_proof_no_replace'); END;
CREATE UNIQUE INDEX IF NOT EXISTS RuntimeNeverStartedCancelProof_jobId_key ON RuntimeNeverStartedCancelProof(jobId);
CREATE UNIQUE INDEX IF NOT EXISTS RuntimeNeverStartedCancelProof_billId_key ON RuntimeNeverStartedCancelProof(billId);
