import { isAbsolute, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

function readOnlyLedgerPath(databaseUrl = process.env.DATABASE_URL) {
  if (!databaseUrl?.startsWith("file:")) throw new Error("release_stuck_freezes_requires_sqlite_url");
  const file = databaseUrl.startsWith("file://")
    ? fileURLToPath(databaseUrl)
    : decodeURIComponent(databaseUrl.slice(5).split(/[?#]/, 1)[0]);
  if (!file || file === ":memory:") throw new Error("release_stuck_freezes_requires_sqlite_file");
  return isAbsolute(file) ? file : resolve("prisma", file);
}

/** Open the existing ledger without Prisma middleware or schema updates. */
export function readStuckFreezeRows() {
  const db = new DatabaseSync(readOnlyLedgerPath(), { readOnly: true });
  try {
    return db.prepare(`
      SELECT b.userId, u.nickname, b.jobId, j.status AS jobStatus, j.pipelineId, j.adapter,
             j.externalId, j.workflowMetaJson, b.id AS billId, b.frozenFen, b.computeFen, b.tokenFen,
             b.billingAuthority, b.controlBillId, j.userId AS jobUserId,
             j.startedAt IS NOT NULL AS jobStarted,
             (j.workerLeaseToken IS NOT NULL OR j.workerLeaseUntil IS NOT NULL) AS jobLeased,
             r.id AS runId, r.status AS runStatus, r.startedAt IS NOT NULL AS runStarted,
             (r.workerLeaseToken IS NOT NULL OR r.workerLeaseUntil IS NOT NULL) AS runLeased
      FROM TaskBill b JOIN Job j ON j.id = b.jobId JOIN User u ON u.id = b.userId
      LEFT JOIN AgentRun r ON r.billingJobId = b.jobId
      WHERE b.status = 'running' AND b.frozenFen > 0
      ORDER BY b.createdAt, b.id
    `).all();
  } finally {
    db.close();
  }
}
