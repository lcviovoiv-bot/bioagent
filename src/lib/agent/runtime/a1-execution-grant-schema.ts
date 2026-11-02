import type { GrantSql } from "./a1-execution-grant-store";

export const EXECUTION_GRANT_SQLITE_DDL = `CREATE TABLE IF NOT EXISTS AgentExecutionGrant (
 runId TEXT NOT NULL, revisionId TEXT NOT NULL, userId TEXT NOT NULL, projectId TEXT NOT NULL,
 approvedContentDigest TEXT NOT NULL, manifestJson TEXT NOT NULL, dispatchId TEXT NOT NULL, nodeLeaseHash TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('issued','claimed','terminal','unknown')),
 executionId TEXT, instance TEXT, startNonce TEXT, epoch BIGINT CHECK(epoch IS NULL OR (typeof(epoch)='integer' AND epoch BETWEEN 1 AND 9007199254740991)),
 leaseUntil BIGINT CHECK(leaseUntil IS NULL OR (typeof(leaseUntil)='integer' AND leaseUntil BETWEEN 0 AND 9007199254740991)),
 cancelPending INTEGER NOT NULL DEFAULT 0, terminalReason TEXT,
 PRIMARY KEY (runId, revisionId),
 CHECK ((state = 'issued' AND executionId IS NULL AND instance IS NULL AND startNonce IS NULL AND epoch IS NULL AND leaseUntil IS NULL)
   OR state = 'terminal'
   OR (state IN ('claimed','unknown') AND executionId IS NOT NULL AND instance IS NOT NULL AND startNonce IS NOT NULL AND epoch IS NOT NULL AND leaseUntil IS NOT NULL))
)`;

/** Reject missing, legacy, or constraint-stripped tables. No migration occurs here. */
export async function assertGrantSchemaReady(tx: GrantSql): Promise<void> {
  const rows = await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type='table' AND name='AgentExecutionGrant'");
  const normalize = (s:string) => s.toLowerCase().replace(/if\s+not\s+exists/g, "").replace(/[\s"`\[\];]/g, "");
  if (rows.length !== 1 || !rows[0].sql || normalize(rows[0].sql) !== normalize(EXECUTION_GRANT_SQLITE_DDL)) throw new Error("grant_schema_not_ready");
}
