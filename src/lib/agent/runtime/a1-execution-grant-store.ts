import { hasPrestartFence } from "./runtime-prestart-failure-close";
import { assertRunNotClosing, readClosingSeal } from "./a1-closing-seal-schema";
import { markRuntimeStarted } from "./runtime-execution-provenance";
import { assertNoRuntimeCloseIntent } from "./runtime-billing-close-intent";
import { createHash, randomBytes } from "node:crypto";
import { assertGrantSchemaReady } from "./a1-execution-grant-schema";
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
  approvedContentDigest: string; manifestJson: string; dispatchId: string;
  state: "issued" | "claimed" | "terminal" | "unknown";
  executionId: string | null; instance: string | null; startNonce: string | null;
  epoch: number | null; leaseUntil: number | null; cancelPending: number;
  terminalReason: string | null;
};
type StoredGrant = Grant & { nodeLeaseHash: string };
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
export { EXECUTION_GRANT_SQLITE_DDL } from "./a1-execution-grant-schema";

function hashToken(token: string): string { return createHash("sha256").update(token).digest("hex"); }
function publicGrant(g: StoredGrant): Grant { const { nodeLeaseHash: _, ...result } = g; return result; }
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

  private async lock(tx: GrantSql, b: Binding): Promise<number> {
    // The first statement is a write even when the run is missing.
    const touched = await tx.execute('UPDATE AgentRun SET id = id WHERE id = ?', b.runId);
    await assertGrantSchemaReady(tx);
    return touched;
  }
  private async findAuthority(tx: GrantSql, b: Binding): Promise<Authority | undefined> {
    const [a] = await tx.query<Authority>(`SELECT r.id AS runId, p.id AS revisionId, r.userId, r.projectId,
      r.status, r.approvedPlanRevisionId, r.cancelRequestedAt, r.workerLeaseToken, r.workerLeaseUntil,
      p.status AS revisionStatus, p.approvedByUserId, p.approvedAt, p.planJson, p.budgetJson, p.inputHash, p.revision
      FROM AgentRun r JOIN AgentPlanRevision p ON p.runId = r.id WHERE r.id = ? AND p.id = ?`, b.runId, b.revisionId);
    return a && a.userId === b.userId && a.projectId === b.projectId ? a : undefined;
  }
  private async authority(tx: GrantSql, b: Binding): Promise<Authority> {
    if (await this.lock(tx,b) !== 1) fail("run_missing");
    return await this.findAuthority(tx,b) ?? fail("binding_mismatch");
  }
  private async grant(tx: GrantSql, b: Binding): Promise<StoredGrant | undefined> {
    const [g] = await tx.query<StoredGrant>('SELECT * FROM AgentExecutionGrant WHERE runId = ? AND revisionId = ?', b.runId, b.revisionId);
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
  private async required(tx: GrantSql, b: Binding): Promise<StoredGrant> {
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

  private async assertDispatchUnfenced(tx: GrantSql,b: Binding): Promise<void> {
    await assertRunNotClosing(tx,b.runId);
    const rows=await tx.query<{jobId:string;billId:string}>(`SELECT j.id AS jobId, bill.id AS billId
      FROM AgentRun r JOIN Job j ON j.id=r.billingJobId JOIN TaskBill bill ON bill.jobId=j.id
      WHERE r.id=? AND r.userId=? AND r.projectId=? AND j.userId=r.userId AND j.projectId=r.projectId
        AND bill.userId=r.userId AND j.adapter='agent-runtime' AND j.externalId=('agent-runtime:' || r.id)`,b.runId,b.userId,b.projectId);
    if(rows.length!==1) fail("runtime_financial_binding_required");
    await assertNoRuntimeCloseIntent(tx,{runId:b.runId,jobId:rows[0].jobId,billId:rows[0].billId});
  }

  async issueForDispatch(b: Binding, expectedNodeLeaseToken: string): Promise<Grant> {
    return this.db.transaction(async tx => {
      const a = await this.authority(tx,b), now = this.time();
      await this.assertDispatchUnfenced(tx,b);
      this.checkDispatch(a,expectedNodeLeaseToken,now);
      await this.excludeOtherActiveRevision(tx,b);
      const { manifestJson, digest } = await this.content(tx,a);
      const hash = hashToken(expectedNodeLeaseToken), old = await this.grant(tx,b);
      if (old) {
        if (old.state !== "issued" || old.executionId !== null || old.instance !== null || old.startNonce !== null || old.epoch !== null || old.leaseUntil !== null) fail("grant_not_issuable");
        if (old.manifestJson !== manifestJson || old.approvedContentDigest !== digest) fail("approved_content_changed");
        if (old.nodeLeaseHash !== hash) await tx.execute("UPDATE AgentExecutionGrant SET dispatchId=?,nodeLeaseHash=? WHERE runId=? AND revisionId=?",randomBytes(32).toString("hex"),hash,b.runId,b.revisionId);
      } else {
        await tx.execute(`INSERT INTO AgentExecutionGrant (runId,revisionId,userId,projectId,approvedContentDigest,manifestJson,dispatchId,nodeLeaseHash,state) VALUES (?,?,?,?,?,?,?,?,'issued')`,b.runId,b.revisionId,b.userId,b.projectId,digest,manifestJson,randomBytes(32).toString("hex"),hash);
      }
      return publicGrant(await this.required(tx,b));
    });
  }
  private nodeAuthority(a: Authority, g: StoredGrant, now: number): boolean {
    return approved(a) && a.cancelRequestedAt == null && a.status === "running" && !!a.workerLeaseToken && timestamp(a.workerLeaseUntil) > now && hashToken(a.workerLeaseToken) === g.nodeLeaseHash;
  }
  private dispatch(g: StoredGrant, id: string): void { if (!id || g.dispatchId !== id) fail("dispatch_mismatch"); }
  async claim(b: Binding, h: Holder, dispatchId: string, digest: string, leaseMs: number): Promise<{action:"start"|"reconcile"; grant:Grant}> {
    validateHolder(h);
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 1 || leaseMs > 300_000) fail("invalid_lease_duration");
    return this.db.transaction(async tx => {
      const a=await this.authority(tx,b), now=this.time(leaseMs), g=await this.required(tx,b);
      await assertRunNotClosing(tx,b.runId);
      this.dispatch(g,dispatchId);
      if (g.state !== "issued") {
        if (!sameHolder(g,h)) fail("already_claimed");
        if (g.state === "claimed" && (g.leaseUntil! <= now || !this.nodeAuthority(a,g,now))) await tx.execute("UPDATE AgentExecutionGrant SET state='unknown' WHERE runId=? AND revisionId=?",b.runId,b.revisionId);
        return {action:"reconcile",grant:publicGrant(await this.required(tx,b))};
      }
      await this.assertDispatchUnfenced(tx,b);
      if (!this.nodeAuthority(a,g,now)) fail("dispatch_lease_invalid");
      await markRuntimeStarted(tx,b.runId,a.workerLeaseToken!,now);
      await this.unchanged(tx,a,g);
      if (g.approvedContentDigest !== digest) fail("digest_mismatch");
      if (g.cancelPending) fail("grant_not_executable");
      await this.excludeOtherActiveRevision(tx,b);
      const freshNow=this.time(leaseMs);
      if(freshNow<now||!this.nodeAuthority(a,g,freshNow))fail("dispatch_lease_invalid");
      await tx.execute("UPDATE AgentExecutionGrant SET state='claimed',executionId=?,instance=?,startNonce=?,epoch=?,leaseUntil=? WHERE runId=? AND revisionId=?",h.executionId,h.instance,h.startNonce,h.epoch,freshNow+leaseMs,b.runId,b.revisionId);
      return {action:"start",grant:publicGrant(await this.required(tx,b))};
    });
  }
  async renew(b: Binding,h: Holder,dispatchId: string,leaseMs: number): Promise<{action:"continue"|"stop_required";grant:Grant}> {
    validateHolder(h);
    if (!Number.isSafeInteger(leaseMs) || leaseMs < 1 || leaseMs > 300_000) fail("invalid_lease_duration");
    return this.db.transaction(async tx => {
      await this.lock(tx,b);
      const now=this.time(leaseMs), g=await this.required(tx,b);
      this.dispatch(g,dispatchId);
      if (!sameHolder(g,h)) fail("renew_denied");
      const prestartClosed=await hasPrestartFence(tx,b.runId);
      const existingSeal=await readClosingSeal(tx,b.runId);
      if(prestartClosed || existingSeal){
        if(g.state==="claimed")await tx.execute("UPDATE AgentExecutionGrant SET state='unknown',cancelPending=1 WHERE runId=? AND revisionId=?",b.runId,b.revisionId);
        return {action:"stop_required",grant:publicGrant(await this.required(tx,b))};
      }
      const a=await this.findAuthority(tx,b);
      let unchanged = false;
      try { if (a) { await this.unchanged(tx,a,g); unchanged=true; } } catch { /* loss of content authority requires stopping */ }
      let freshNow:number;try{freshNow=this.time(leaseMs);}catch{freshNow=NaN;}
      if (!Number.isSafeInteger(freshNow) || freshNow<now || g.state !== "claimed" || g.cancelPending || g.leaseUntil! <= freshNow || !a || !this.nodeAuthority(a,g,freshNow) || !unchanged) {
        if (g.state === "claimed") await tx.execute("UPDATE AgentExecutionGrant SET state='unknown' WHERE runId=? AND revisionId=?",b.runId,b.revisionId);
        return {action:"stop_required",grant:publicGrant(await this.required(tx,b))};
      }
      await tx.execute("UPDATE AgentExecutionGrant SET leaseUntil=? WHERE runId=? AND revisionId=?",Math.max(g.leaseUntil!,freshNow+leaseMs),b.runId,b.revisionId);
      return {action:"continue",grant:publicGrant(await this.required(tx,b))};
    });
  }
  async holderStatus(b: Binding,h: Holder,dispatchId: string): Promise<{state:Grant["state"];authority:boolean;leaseUntil:number|null;cancelPending:boolean}> {
    validateHolder(h);
    return this.db.transaction(async tx => {
      await this.lock(tx,b);
      const g=await this.required(tx,b),now=this.time();
      this.dispatch(g,dispatchId);
      if (!sameHolder(g,h)) fail("holder_mismatch");
      const prestartClosed=await hasPrestartFence(tx,b.runId);
      const existingSeal=await readClosingSeal(tx,b.runId);
      if(prestartClosed || existingSeal){
        if(g.state==="claimed"){await tx.execute("UPDATE AgentExecutionGrant SET state='unknown',cancelPending=1 WHERE runId=? AND revisionId=?",b.runId,b.revisionId);g.state="unknown";}
        return {state:g.state,authority:false,leaseUntil:g.leaseUntil,cancelPending:true};
      }
      const a=await this.findAuthority(tx,b);
      let unchanged=false; try { if (a) { await this.unchanged(tx,a,g); unchanged=true; } } catch { /* report lost authority */ }
      let freshNow:number;try{freshNow=this.time();}catch{freshNow=NaN;}
      const valid=Number.isSafeInteger(freshNow) && freshNow>=now && g.state === "claimed" && !g.cancelPending && g.leaseUntil! > freshNow && !!a && this.nodeAuthority(a,g,freshNow) && unchanged;
      if (g.state === "claimed" && !valid) {
        await tx.execute("UPDATE AgentExecutionGrant SET state='unknown' WHERE runId=? AND revisionId=?",b.runId,b.revisionId);
        g.state = "unknown";
      }
      return {state:g.state,authority:valid,leaseUntil:g.leaseUntil,cancelPending:!!g.cancelPending || (a != null && a.cancelRequestedAt != null)};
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
