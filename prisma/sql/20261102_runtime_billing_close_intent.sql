CREATE TABLE IF NOT EXISTS RuntimeBillingCloseEvidence (
 runId TEXT NOT NULL PRIMARY KEY, jobId TEXT NOT NULL, billId TEXT NOT NULL,
 protocol TEXT NOT NULL CHECK(protocol = 'dispatch-grant-v1'),
 terminalStatus TEXT NOT NULL CHECK(terminalStatus IN ('completed','failed','cancelled')),
 mode TEXT NOT NULL CHECK(mode IN ('settle','forfeit')),
 actualFen INTEGER NOT NULL CHECK(actualFen >= 0), reason TEXT NOT NULL CHECK(length(reason) > 0),
 revisionSetDigest TEXT NOT NULL CHECK(length(revisionSetDigest) = 64), cleanupDigest TEXT NOT NULL CHECK(length(cleanupDigest) = 64),
 fundingAuthority TEXT NOT NULL CHECK(fundingAuthority IN ('local','control')), fundingControlBillId TEXT NOT NULL,
 amountSourceDigest TEXT NOT NULL CHECK(length(amountSourceDigest) = 64), proofDigest TEXT NOT NULL CHECK(length(proofDigest) = 64)
);
CREATE TABLE IF NOT EXISTS RuntimeBillingCloseIntent (
 runId TEXT NOT NULL PRIMARY KEY, jobId TEXT NOT NULL, billId TEXT NOT NULL,
 authority TEXT NOT NULL CHECK(authority IN ('local','control')), controlBillId TEXT NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN ('settle','forfeit')), actualFen INTEGER NOT NULL CHECK(actualFen >= 0),
 reason TEXT NOT NULL CHECK(length(reason) > 0), evidenceDigest TEXT NOT NULL CHECK(length(evidenceDigest) = 64), payloadDigest TEXT NOT NULL CHECK(length(payloadDigest) = 64),
 state TEXT NOT NULL CHECK(state IN ('prepared','external_unknown','completed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS RuntimeBillingCloseEvidence_jobId_key ON RuntimeBillingCloseEvidence(jobId);
CREATE UNIQUE INDEX IF NOT EXISTS RuntimeBillingCloseEvidence_billId_key ON RuntimeBillingCloseEvidence(billId);
CREATE UNIQUE INDEX IF NOT EXISTS RuntimeBillingCloseIntent_jobId_key ON RuntimeBillingCloseIntent(jobId);
CREATE UNIQUE INDEX IF NOT EXISTS RuntimeBillingCloseIntent_billId_key ON RuntimeBillingCloseIntent(billId);
