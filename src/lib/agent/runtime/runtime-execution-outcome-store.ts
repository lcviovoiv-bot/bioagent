import type { GrantDatabase, GrantSql } from "./a1-execution-grant-store";
import { assertGrantSchemaReady } from "./a1-execution-grant-schema";
import { approvedContentDigest, approvedContentJson, validateApprovedContent } from "./a1-approved-content";
import { authenticatedExecutionOutcome, verifyExecutionOutcomeReceipt,
  type VerifiedExecutionOutcome, type ExecutionOutcomeKeyRegistry } from "./a1-execution-outcome-receipt";

/** Written only by the Node dispatch authority from current approved grant/principal/request records. Never derive it from an incoming receipt. */
export const OUTCOME_DISPATCH_DDL = `CREATE TABLE IF NOT EXISTS RuntimeExecutionOutcomeDispatchBinding (
 runId TEXT NOT NULL, revisionId TEXT NOT NULL, dispatchId TEXT NOT NULL,
 revision BIGINT NOT NULL CHECK(typeof(revision)='integer' AND revision BETWEEN 1 AND 9007199254740991),
 userId TEXT NOT NULL, projectId TEXT NOT NULL, approvedContentDigest TEXT NOT NULL CHECK(length(approvedContentDigest)=64),
 requestDigest TEXT NOT NULL CHECK(length(requestDigest)=64), deploymentId TEXT NOT NULL, signerId TEXT NOT NULL, kid TEXT NOT NULL,
 keyFingerprint TEXT NOT NULL CHECK(length(keyFingerprint)=64),
 executionId TEXT NOT NULL, instance TEXT NOT NULL, startNonce TEXT NOT NULL,
 epoch BIGINT NOT NULL CHECK(typeof(epoch)='integer' AND epoch BETWEEN 1 AND 9007199254740991),
 PRIMARY KEY(runId,revisionId,dispatchId)
)`;
export const OUTCOME_RECEIPT_DDL = `CREATE TABLE IF NOT EXISTS RuntimeExecutionOutcomeReceipt (
 runId TEXT NOT NULL, revisionId TEXT NOT NULL, dispatchId TEXT NOT NULL,
 seq BIGINT NOT NULL CHECK(typeof(seq)='integer' AND seq BETWEEN 1 AND 9007199254740991),
 terminalStatus TEXT NOT NULL CHECK(terminalStatus IN ('completed','failed','cancelled')),
 issuedAtMs BIGINT NOT NULL CHECK(typeof(issuedAtMs)='integer' AND issuedAtMs BETWEEN 0 AND 9007199254740991),
 rawToken TEXT NOT NULL, payloadJson TEXT NOT NULL, payloadDigest TEXT NOT NULL CHECK(length(payloadDigest)=64),
 keyFingerprint TEXT NOT NULL CHECK(length(keyFingerprint)=64),
 verifiedAtMs BIGINT NOT NULL CHECK(typeof(verifiedAtMs)='integer' AND verifiedAtMs BETWEEN 0 AND 9007199254740991),
 verification TEXT NOT NULL CHECK(verification='signature_authenticated_v1'),
 PRIMARY KEY(runId,revisionId,dispatchId,seq),
 FOREIGN KEY(runId,revisionId,dispatchId) REFERENCES RuntimeExecutionOutcomeDispatchBinding(runId,revisionId,dispatchId)
)`;
export const OUTCOME_TRIGGERS = [
  ...["RuntimeExecutionOutcomeDispatchBinding", "RuntimeExecutionOutcomeReceipt"].flatMap(table => [
    `CREATE TRIGGER IF NOT EXISTS ${table}_no_update BEFORE UPDATE ON ${table} BEGIN SELECT RAISE(ABORT,'outcome_immutable'); END`,
    `CREATE TRIGGER IF NOT EXISTS ${table}_no_delete BEFORE DELETE ON ${table} BEGIN SELECT RAISE(ABORT,'outcome_no_delete'); END`,
    `CREATE TRIGGER IF NOT EXISTS ${table}_no_replace BEFORE INSERT ON ${table} WHEN EXISTS (SELECT 1 FROM ${table} WHERE runId=NEW.runId AND revisionId=NEW.revisionId AND dispatchId=NEW.dispatchId${table === "RuntimeExecutionOutcomeReceipt" ? " AND seq=NEW.seq" : ""}) BEGIN SELECT RAISE(ABORT,'outcome_no_replace'); END`,
  ]),
] as const;
const normalize = (s: string) => s.replace(/\bIF\s+NOT\s+EXISTS\b/i, "").replace(/\s+/g, " ").trim().replace(/;$/, "");
function fail(code: string): never { throw new Error(`execution_outcome_${code}`); }
export async function assertExecutionOutcomeSchemaReady(tx: GrantSql): Promise<void> {
  const objects = [["table", "RuntimeExecutionOutcomeDispatchBinding", OUTCOME_DISPATCH_DDL],
    ["table", "RuntimeExecutionOutcomeReceipt", OUTCOME_RECEIPT_DDL],
    ...OUTCOME_TRIGGERS.map(ddl => ["trigger", ddl.split(" ")[5], ddl])];
  for (const [type, name, ddl] of objects) {
    const rows = await tx.query<{ sql: string }>("SELECT sql FROM sqlite_master WHERE type=? AND name=?", type, name);
    if (rows.length !== 1 || !rows[0].sql || normalize(rows[0].sql) !== normalize(ddl)) fail("schema_not_ready");
  }
}
function safeInteger(value: unknown): number {
  if (typeof value !== "number" && typeof value !== "bigint") fail("stored_integer_invalid");
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 0 || Object.is(n, -0)) fail("stored_integer_invalid");
  return n;
}
/** Records authenticated claims only. No grant transition, cleanup inference, price calculation or settlement. */
export class ExecutionOutcomeStore {
  constructor(private readonly db: GrantDatabase, private readonly keys: ExecutionOutcomeKeyRegistry,
    private readonly now: () => number = Date.now) {}

  async append(value: VerifiedExecutionOutcome): Promise<{ inserted: boolean; payloadDigest: string }> {
    // A plain object, JSON round trip or cast is not evidence of module verification.
    const original = authenticatedExecutionOutcome(value);
    return this.db.transaction(async tx => {
      const p = original.payload;
      if (await tx.execute("UPDATE AgentRun SET id=id WHERE id=?", p.runId) !== 1) fail("run_missing");
      await assertGrantSchemaReady(tx);
      await assertExecutionOutcomeSchemaReady(tx);
      const grants = await tx.query<Record<string, unknown>>(`SELECT g.*,p.revision AS revisionNumber,p.runId AS revisionRunId,
        r.userId AS runUserId,r.projectId AS runProjectId
        FROM AgentExecutionGrant g JOIN AgentRun r ON r.id=g.runId JOIN AgentPlanRevision p ON p.id=g.revisionId
        WHERE g.runId=? AND g.revisionId=?`, p.runId, p.revisionId);
      if (grants.length !== 1) fail("grant_missing");
      const g = grants[0];
      if (g.state !== "claimed" && g.state !== "unknown" && g.state !== "terminal") fail("grant_not_started");
      if (g.revisionRunId !== p.runId || g.runUserId !== p.userId || g.runProjectId !== p.projectId
        || safeInteger(g.revisionNumber) !== p.revision || safeInteger(g.epoch) !== p.epoch) fail("grant_binding_mismatch");
      for (const key of ["userId", "projectId", "approvedContentDigest", "dispatchId", "executionId", "instance", "startNonce"] as const) {
        if (g[key] !== p[key]) fail("grant_binding_mismatch");
      }
      let manifest;
      try { manifest = validateApprovedContent(JSON.parse(String(g.manifestJson))); }
      catch { fail("manifest_invalid"); }
      if (approvedContentJson(manifest) !== g.manifestJson || approvedContentDigest(manifest) !== p.approvedContentDigest
        || manifest.runId !== p.runId || manifest.revisionId !== p.revisionId || manifest.revision !== p.revision
        || manifest.userId !== p.userId || manifest.projectId !== p.projectId) fail("manifest_binding_mismatch");
      const bindings = await tx.query<Record<string, unknown>>(`SELECT * FROM RuntimeExecutionOutcomeDispatchBinding
        WHERE runId=? AND revisionId=? AND dispatchId=?`, p.runId, p.revisionId, p.dispatchId);
      if (bindings.length !== 1) fail("dispatch_binding_missing");
      const binding = bindings[0];
      for (const key of ["deploymentId", "signerId", "kid", "userId", "projectId", "approvedContentDigest", "requestDigest", "executionId", "instance", "startNonce"] as const) {
        if (binding[key] !== p[key]) fail("dispatch_binding_mismatch");
      }
      if (safeInteger(binding.revision) !== p.revision || safeInteger(binding.epoch) !== p.epoch) fail("dispatch_binding_mismatch");
      // Verification is a point-in-time fact, not permanent authorization. Recheck revocation/window here,
      // even for idempotent replays; downstream consumers must independently recheck their own policy.
      const current = authenticatedExecutionOutcome(verifyExecutionOutcomeReceipt(original.token, this.keys, this.now()));
      if (current.keyFingerprint !== binding.keyFingerprint || current.keyFingerprint !== original.keyFingerprint) fail("key_binding_mismatch");
      const old = await tx.query<{ rawToken: string; payloadJson: string; payloadDigest: string; keyFingerprint: string }>(`SELECT rawToken,payloadJson,payloadDigest,keyFingerprint FROM RuntimeExecutionOutcomeReceipt
        WHERE runId=? AND revisionId=? AND dispatchId=? AND seq=?`, p.runId, p.revisionId, p.dispatchId, p.seq);
      if (old.length) {
        if (old.length !== 1 || old[0].rawToken !== current.token || old[0].payloadJson !== current.payloadJson
          || old[0].payloadDigest !== current.payloadDigest || old[0].keyFingerprint !== current.keyFingerprint) fail("sequence_conflict");
        return { inserted: false, payloadDigest: current.payloadDigest };
      }
      // Existing authenticated history survives a later grant terminal transition. New observations do not.
      if (g.state !== "claimed" && g.state !== "unknown") fail("grant_not_started");
      const latest = await tx.query<{ seq: number | bigint; issuedAtMs: number | bigint; terminalStatus: string }>(`SELECT seq,issuedAtMs,terminalStatus FROM RuntimeExecutionOutcomeReceipt
        WHERE runId=? AND revisionId=? AND dispatchId=? ORDER BY seq DESC LIMIT 1`, p.runId, p.revisionId, p.dispatchId);
      if (latest.length && p.seq <= safeInteger(latest[0].seq)) fail("sequence_stale");
      if (latest.length && (p.issuedAtMs < safeInteger(latest[0].issuedAtMs) || p.terminalStatus !== latest[0].terminalStatus)) fail("terminal_conflict");
      await tx.execute(`INSERT INTO RuntimeExecutionOutcomeReceipt
        (runId,revisionId,dispatchId,seq,terminalStatus,issuedAtMs,rawToken,payloadJson,payloadDigest,keyFingerprint,verifiedAtMs,verification)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, p.runId,p.revisionId,p.dispatchId,p.seq,p.terminalStatus,p.issuedAtMs,
        current.token,current.payloadJson,current.payloadDigest,current.keyFingerprint,current.verifiedAtMs,current.verification);
      return { inserted: true, payloadDigest: current.payloadDigest };
    });
  }
}
