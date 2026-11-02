CREATE TABLE IF NOT EXISTS RuntimeFundingEpoch (
 epochId TEXT NOT NULL PRIMARY KEY, protocol TEXT NOT NULL CHECK(protocol='local-funding-origin-v1'),
 authority TEXT NOT NULL CHECK(authority='local'), scopeJson TEXT NOT NULL, evidenceJson TEXT NOT NULL,
 evidenceDigest TEXT NOT NULL CHECK(length(evidenceDigest)=64), state TEXT NOT NULL CHECK(state IN ('active','quarantined'))
);
CREATE TABLE IF NOT EXISTS RuntimeFundingOrigin (
 runId TEXT NOT NULL PRIMARY KEY, jobId TEXT NOT NULL, userId TEXT NOT NULL, projectId TEXT NOT NULL,
 epochId TEXT NOT NULL, protocol TEXT NOT NULL CHECK(protocol='local-funding-origin-v1'), authority TEXT NOT NULL CHECK(authority='local')
);
CREATE TABLE IF NOT EXISTS RuntimeFundingDecision (
 runId TEXT NOT NULL PRIMARY KEY, jobId TEXT NOT NULL, userId TEXT NOT NULL, projectId TEXT NOT NULL, epochId TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('local_freeze','no_funds_close')), billId TEXT, freezeLedgerId TEXT,
 amountFen BIGINT NOT NULL CHECK(typeof(amountFen)='integer' AND amountFen>=0 AND amountFen<=9007199254740991), requestDigest TEXT NOT NULL CHECK(length(requestDigest)=64), payloadDigest TEXT NOT NULL CHECK(length(payloadDigest)=64),
 CHECK((kind='local_freeze' AND billId IS NOT NULL AND freezeLedgerId IS NOT NULL AND amountFen>0) OR (kind='no_funds_close' AND billId IS NULL AND freezeLedgerId IS NULL AND amountFen=0))
);
CREATE UNIQUE INDEX IF NOT EXISTS RuntimeFundingOrigin_jobId_key ON RuntimeFundingOrigin(jobId);
CREATE UNIQUE INDEX IF NOT EXISTS RuntimeFundingDecision_jobId_key ON RuntimeFundingDecision(jobId);
CREATE UNIQUE INDEX IF NOT EXISTS RuntimeFundingDecision_billId_key ON RuntimeFundingDecision(billId);
CREATE UNIQUE INDEX IF NOT EXISTS RuntimeFundingDecision_freezeLedgerId_key ON RuntimeFundingDecision(freezeLedgerId);
CREATE TRIGGER IF NOT EXISTS RuntimeFundingEpoch_no_delete BEFORE DELETE ON RuntimeFundingEpoch BEGIN SELECT RAISE(ABORT,'funding_epoch_immutable'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeFundingEpoch_no_update BEFORE UPDATE ON RuntimeFundingEpoch WHEN NEW.epochId IS NOT OLD.epochId OR NEW.protocol IS NOT OLD.protocol OR NEW.authority IS NOT OLD.authority OR NEW.scopeJson IS NOT OLD.scopeJson OR NEW.evidenceJson IS NOT OLD.evidenceJson OR NEW.evidenceDigest IS NOT OLD.evidenceDigest OR NOT (OLD.state='active' AND NEW.state='quarantined') BEGIN SELECT RAISE(ABORT,'funding_epoch_immutable'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeFundingEpoch_no_replace BEFORE INSERT ON RuntimeFundingEpoch WHEN EXISTS(SELECT 1 FROM RuntimeFundingEpoch WHERE epochId=NEW.epochId) BEGIN SELECT RAISE(ABORT,'funding_epoch_immutable'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeFundingOrigin_no_delete BEFORE DELETE ON RuntimeFundingOrigin BEGIN SELECT RAISE(ABORT,'funding_origin_immutable'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeFundingOrigin_no_update BEFORE UPDATE ON RuntimeFundingOrigin BEGIN SELECT RAISE(ABORT,'funding_origin_immutable'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeFundingOrigin_no_replace BEFORE INSERT ON RuntimeFundingOrigin WHEN EXISTS(SELECT 1 FROM RuntimeFundingOrigin WHERE runId=NEW.runId OR jobId=NEW.jobId) BEGIN SELECT RAISE(ABORT,'funding_origin_immutable'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeFundingDecision_no_delete BEFORE DELETE ON RuntimeFundingDecision BEGIN SELECT RAISE(ABORT,'funding_decision_immutable'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeFundingDecision_no_update BEFORE UPDATE ON RuntimeFundingDecision BEGIN SELECT RAISE(ABORT,'funding_decision_immutable'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeFundingDecision_no_replace BEFORE INSERT ON RuntimeFundingDecision WHEN EXISTS(SELECT 1 FROM RuntimeFundingDecision WHERE runId=NEW.runId OR jobId=NEW.jobId OR (NEW.billId IS NOT NULL AND billId=NEW.billId) OR (NEW.freezeLedgerId IS NOT NULL AND freezeLedgerId=NEW.freezeLedgerId)) BEGIN SELECT RAISE(ABORT,'funding_decision_immutable'); END;

CREATE TRIGGER IF NOT EXISTS RuntimeFundingOrigin_binding BEFORE INSERT ON RuntimeFundingOrigin WHEN NOT EXISTS(SELECT 1 FROM AgentRun r WHERE r.id=NEW.runId AND r.userId=NEW.userId AND r.projectId=NEW.projectId AND r.billingJobId IS NULL AND r.status='waiting_for_approval' AND r.startedAt IS NULL AND r.cancelRequestedAt IS NULL AND r.workerLeaseToken IS NULL AND r.attempt=0) OR NEW.jobId<>('ar_'||NEW.runId) OR EXISTS(SELECT 1 FROM Job WHERE id=NEW.jobId) OR NOT EXISTS(SELECT 1 FROM RuntimeFundingEpoch WHERE epochId=NEW.epochId) BEGIN SELECT RAISE(ABORT,'funding_origin_binding'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeFundingDecision_binding BEFORE INSERT ON RuntimeFundingDecision WHEN NOT EXISTS(SELECT 1 FROM RuntimeFundingOrigin o WHERE o.runId=NEW.runId AND o.jobId=NEW.jobId AND o.userId=NEW.userId AND o.projectId=NEW.projectId AND o.epochId=NEW.epochId) OR (NEW.kind='no_funds_close' AND EXISTS(SELECT 1 FROM TaskBill WHERE jobId=NEW.jobId)) OR (NEW.kind='local_freeze' AND NOT EXISTS(SELECT 1 FROM TaskBill b JOIN WalletLedger l ON l.id=NEW.freezeLedgerId WHERE b.id=NEW.billId AND b.jobId=NEW.jobId AND b.userId=NEW.userId AND b.status='running' AND b.billingAuthority='local' AND b.controlBillId='' AND b.frozenFen=NEW.amountFen AND l.billId=b.id AND l.userId=NEW.userId AND l.kind='freeze' AND l.amountFen=NEW.amountFen)) BEGIN SELECT RAISE(ABORT,'funding_decision_binding'); END;
