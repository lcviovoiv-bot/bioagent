import { approvedContentDigest, approvedContentJson, validateApprovedContent, type ApprovedContent } from "./a1-approved-content";

/** Values are always bound parameters. Implement transaction with Prisma's
 * interactive $transaction (SQLite), or BEGIN IMMEDIATE; never autocommit it. */
export interface GrantSql {
  execute(sql: string, ...values: (string | number | null)[]): Promise<number>;
  query<T>(sql: string, ...values: (string | number | null)[]): Promise<T[]>;
}
export interface GrantDatabase {
  transaction<T>(fn: (tx: GrantSql) => Promise<T>): Promise<T>;
}
export interface PrismaGrantTransaction {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
}
/** SQLite Prisma adapter; callers own client lifecycle and approved migration.
 * SQL is constant application text; untrusted values use positional bindings. */
export function prismaGrantDatabase(client: {
  $transaction<T>(fn: (tx: PrismaGrantTransaction) => Promise<T>): Promise<T>;
}): GrantDatabase {
  return { transaction: fn => client.$transaction(tx => fn({
    execute: (sql,...values) => tx.$executeRawUnsafe(sql,...values),
    query: <T>(sql: string,...values: (string | number | null)[]) => tx.$queryRawUnsafe<T[]>(sql,...values),
  })) };
}
export type Binding = { runId: string; revisionId: string; userId: string; projectId: string };
export type Holder = { executionId: string; instance: string; startNonce: string; epoch: number };
export type Grant = Binding & {
  approvedContentDigest: string; manifestJson: string;
  state: "issued" | "claimed" | "terminal" | "unknown";
  executionId: string | null; instance: string | null; startNonce: string | null;
  epoch: number | null; leaseUntil: number | null; cancelPending: number;
  terminalReason: string | null;
};
type Authority = Binding & {
  status: string; approvedPlanRevisionId: string | null; cancelRequestedAt: unknown;
    workerLeaseToken: string | null; workerLeaseUntil: string | number | bigint | Date | null;
  revisionStatus: string; approvedByUserId: string | null; approvedAt: unknown;
  planJson: string; budgetJson: string; inputHash: string; revision: number;
};
/** Called only in the locked approval transaction. Must read authoritative file
 * and policy records, validate canonical content, and return canonical JSON.
 * Transport receipts, paths, and caller supplied manifests are NOT authority. */
export type ReadApprovedManifest = (tx: GrantSql, authority: Readonly<Authority>) => Promise<ApprovedContent>;

/** Explicit migration artifact, not automatically applied on application startup. */
export const EXECUTION_GRANT_SQLITE_DDL = `CREATE TABLE IF NOT EXISTS AgentExecutionGrant (
 runId TEXT NOT NULL, revisionId TEXT NOT NULL, userId TEXT NOT NULL, projectId TEXT NOT NULL,
 approvedContentDigest TEXT NOT NULL, manifestJson TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('issued','claimed','terminal','unknown')),
 executionId TEXT, instance TEXT, startNonce TEXT, epoch INTEGER, leaseUntil INTEGER,
 cancelPending INTEGER NOT NULL DEFAULT 0, terminalReason TEXT,
 PRIMARY KEY (runId, revisionId),
 CHECK ((state = 'issued' AND executionId IS NULL AND instance IS NULL AND startNonce IS NULL AND epoch IS NULL AND leaseUntil IS NULL)
   OR state = 'terminal'
   OR (state IN ('claimed','unknown') AND executionId IS NOT NULL AND instance IS NOT NULL AND startNonce IS NOT NULL AND epoch IS NOT NULL AND leaseUntil IS NOT NULL))
)`;

function fail(message: string): never { throw new Error(message); }
function timestamp(value: Authority["workerLeaseUntil"]): number {
  return typeof value === "number" || typeof value === "bigint" ? Number(value) : value == null ? NaN : new Date(value).getTime();
}
function sameHolder(g: Grant, h: Holder): boolean {
  return g.executionId === h.executionId && g.instance === h.instance && g.startNonce === h.startNonce && g.epoch === h.epoch;
}
function validateHolder(h: Holder): void {
  if (![h.executionId, h.instance, h.startNonce].every(x => typeof x === "string" && x.length > 0 && x.length <= 256)
      || !Number.isSafeInteger(h.epoch) || h.epoch < 1) fail("invalid_holder");
}
function approved(a: Authority): boolean {
  return a.approvedPlanRevisionId === a.revisionId && a.revisionStatus === "approved"
    && a.approvedByUserId === a.userId && a.approvedAt != null;
}

export class ExecutionGrantStore {
  constructor(private readonly db: GrantDatabase, private readonly readApprovedManifest: ReadApprovedManifest,
    private readonly now: () => number = Date.now) {}

  private async authority(tx: GrantSql, b: Binding): Promise<Authority> {
    // First write acquires SQLite's writer lock, serializing with ALL AgentRun
    // updates, including existing cancellation routes and Node lease turnover.
    const touched = await tx.execute('UPDATE AgentRun SET id = id WHERE id = ?', b.runId);
    if (touched !== 1) fail("run_missing");
    const [a] = await tx.query<Authority>(`SELECT r.id AS runId, p.id AS revisionId, r.userId, r.projectId,
      r.status, r.approvedPlanRevisionId, r.cancelRequestedAt, r.workerLeaseToken, r.workerLeaseUntil,
      p.status AS revisionStatus, p.approvedByUserId, p.approvedAt, p.planJson, p.budgetJson, p.inputHash, p.revision
      FROM AgentRun r JOIN AgentPlanRevision p ON p.runId = r.id WHERE r.id = ? AND p.id = ?`, b.runId, b.revisionId);
    if (!a || a.userId !== b.userId || a.projectId !== b.projectId) fail("binding_mismatch");
    return a;
  }
  private async grant(tx: GrantSql, b: Binding): Promise<Grant | undefined> {
    const [g] = await tx.query<Grant>('SELECT * FROM AgentExecutionGrant WHERE runId = ? AND revisionId = ?', b.runId, b.revisionId);
    if (g && (g.userId !== b.userId || g.projectId !== b.projectId)) fail("grant_binding_mismatch");
    // Prisma raw SQLite INTEGER columns may be returned as bigint.
    if (g) {
      for (const key of ["epoch", "leaseUntil", "cancelPending"] as const) {
        if (g[key] != null) {
          const value = Number(g[key]);
          if (!Number.isSafeInteger(value)) fail("invalid_persisted_integer");
          g[key] = value;
        }
      }
    }
    return g;
  }
  private async required(tx: GrantSql, b: Binding): Promise<Grant> {
    return await this.grant(tx, b) ?? fail("grant_missing");
  }
  private checkDispatch(a: Authority, token: string, now: number): void {
    if (!approved(a) || a.cancelRequestedAt != null || a.status !== "running") fail("run_not_executable");
    if (!token || a.workerLeaseToken !== token || !(timestamp(a.workerLeaseUntil) > now)) fail("dispatch_lease_invalid");
  }

  private async content(tx: GrantSql,a: Authority): Promise<{ manifestJson: string; digest: string }> {
    const m = validateApprovedContent(await this.readApprovedManifest(tx,a));
    if (m.runId !== a.runId || m.revisionId !== a.revisionId || m.revision !== Number(a.revision)
      || m.userId !== a.userId || m.projectId !== a.projectId || m.inputHash !== a.inputHash) fail("manifest_binding_mismatch");
    return { manifestJson: approvedContentJson(m), digest: approvedContentDigest(m) };
  }
  private time(leaseMs = 0): number {
    const now = this.now();
    if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(now + leaseMs)) fail("invalid_clock");
    return now;
  }
  private async unchanged(tx: GrantSql,a: Authority,g: Grant): Promise<void> {
    const c = await this.content(tx,a);
    if (c.manifestJson !== g.manifestJson || c.digest !== g.approvedContentDigest) fail("approved_content_changed");
  }
  private async excludeOtherActiveRevision(tx: GrantSql,b: Binding): Promise<void> {
    // Must run under the same AgentRun write lock as issuance/first claim.
    // Approval changes cannot establish that an earlier execution has stopped.
    const active = await tx.query<{ revisionId: string }>(`SELECT revisionId FROM AgentExecutionGrant
      WHERE runId=? AND revisionId<>? AND state IN ('claimed','unknown') LIMIT 1`,b.runId,b.revisionId);
    if (active.length) fail("other_revision_active");
  }

  async issue(b: Binding): Promise<Grant> {
    return this.db.transaction(async tx => {
      const a = await this.authority(tx, b);
      if (!approved(a) || a.cancelRequestedAt != null || !["queued", "running"].includes(a.status)) fail("run_not_approved");
      await this.excludeOtherActiveRevision(tx,b);
      const { manifestJson, digest: approvedContentDigest } = await this.content(tx,a);
      const old = await this.grant(tx, b);
      if (old) {
        if (old.manifestJson !== manifestJson || old.approvedContentDigest !== approvedContentDigest) fail("approved_content_changed");
        return old;
      }
      await tx.execute(`INSERT INTO AgentExecutionGrant
        (runId,revisionId,userId,projectId,approvedContentDigest,manifestJson,state) VALUES (?,?,?,?,?,?,'issued')`,
        b.runId,b.revisionId,b.userId,b.projectId,approvedContentDigest,manifestJson);
      return this.required(tx,b);
    });
  }

  /** Only 'start' authorizes a first launch. Replay/unknown MUST reconcile the
   * original execution; neither lease expiry nor a lost response permits spawn. */
  async claim(b: Binding, h: Holder, dispatchToken: string, digest: string, leaseMs: number): Promise<{ action: "start" | "reconcile"; grant: Grant }> {
    validateHolder(h);
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 1 || leaseMs > 300_000) fail("invalid_lease_duration");
    return this.db.transaction(async tx => {
      const a = await this.authority(tx,b), now = this.time(leaseMs);
      this.checkDispatch(a,dispatchToken,now);
      const g = await this.required(tx,b);
      await this.unchanged(tx,a,g);
      if (g.approvedContentDigest !== digest) fail("digest_mismatch");
      if (g.cancelPending || g.state === "terminal") fail("grant_not_executable");
      if (g.state !== "issued") {
        if (!sameHolder(g,h)) fail("already_claimed");
        if (g.state === "claimed" && g.leaseUntil! <= now)
          await tx.execute("UPDATE AgentExecutionGrant SET state = 'unknown' WHERE runId = ? AND revisionId = ?",b.runId,b.revisionId);
        return { action: "reconcile", grant: await this.required(tx,b) };
      }
      await this.excludeOtherActiveRevision(tx,b);
      await tx.execute(`UPDATE AgentExecutionGrant SET state = 'claimed',executionId=?,instance=?,startNonce=?,epoch=?,leaseUntil=?
        WHERE runId=? AND revisionId=?`,h.executionId,h.instance,h.startNonce,h.epoch,now+leaseMs,b.runId,b.revisionId);
      return { action: "start", grant: await this.required(tx,b) };
    });
  }

  async renew(b: Binding,h: Holder,dispatchToken: string,leaseMs: number): Promise<Grant> {
    validateHolder(h);
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 1 || leaseMs > 300_000) fail("invalid_lease_duration");
    return this.db.transaction(async tx => {
      const a = await this.authority(tx,b), now = this.time(leaseMs);
      this.checkDispatch(a,dispatchToken,now);
      const g = await this.required(tx,b);
      await this.unchanged(tx,a,g);
      if (!sameHolder(g,h) || g.cancelPending || g.state !== "claimed") fail("renew_denied");
      if (g.leaseUntil! <= now) {
        await tx.execute("UPDATE AgentExecutionGrant SET state='unknown' WHERE runId=? AND revisionId=?",b.runId,b.revisionId);
        return this.required(tx,b); // Never revive an expired holder.
      }
      await tx.execute("UPDATE AgentExecutionGrant SET leaseUntil=? WHERE runId=? AND revisionId=?",Math.max(g.leaseUntil!,now+leaseMs),b.runId,b.revisionId);
      return this.required(tx,b);
    });
  }

  async cancel(b: Binding): Promise<{ pendingCleanup: boolean }> {
    return this.db.transaction(async tx => {
      const a = await this.authority(tx,b);
      if (a.approvedPlanRevisionId !== b.revisionId) fail("cancel_revision_mismatch");
      await tx.execute('UPDATE AgentRun SET cancelRequestedAt=COALESCE(cancelRequestedAt,?) WHERE id=?',this.time(),b.runId);
      await tx.execute("UPDATE AgentExecutionGrant SET state='terminal',terminalReason='cancelled_before_claim' WHERE runId=? AND state='issued'",b.runId);
      // Include older revisions: changing approval cannot erase an existing process.
      await tx.execute("UPDATE AgentExecutionGrant SET cancelPending=1 WHERE runId=? AND state IN ('claimed','unknown')",b.runId);
      const pending = await tx.query<{ runId: string }>("SELECT runId FROM AgentExecutionGrant WHERE runId=? AND state IN ('claimed','unknown')",b.runId);
      return { pendingCleanup: pending.length > 0 };
    });
  }
}
