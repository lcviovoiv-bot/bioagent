CREATE TABLE IF NOT EXISTS AgentExecutionGrant (
 runId TEXT NOT NULL, revisionId TEXT NOT NULL, userId TEXT NOT NULL, projectId TEXT NOT NULL,
 approvedContentDigest TEXT NOT NULL, manifestJson TEXT NOT NULL, dispatchId TEXT NOT NULL, nodeLeaseHash TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('issued','claimed','terminal','unknown')),
 executionId TEXT, instance TEXT, startNonce TEXT, epoch INTEGER, leaseUntil BIGINT,
 cancelPending INTEGER NOT NULL DEFAULT 0, terminalReason TEXT,
 PRIMARY KEY (runId, revisionId),
 CHECK ((state = 'issued' AND executionId IS NULL AND instance IS NULL AND startNonce IS NULL AND epoch IS NULL AND leaseUntil IS NULL)
   OR state = 'terminal'
   OR (state IN ('claimed','unknown') AND executionId IS NOT NULL AND instance IS NOT NULL AND startNonce IS NOT NULL AND epoch IS NOT NULL AND leaseUntil IS NOT NULL))
);
