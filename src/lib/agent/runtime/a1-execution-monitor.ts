import { readClosingSeal } from "./a1-closing-seal-schema";
import { createHash } from "node:crypto";
import type { A1DispatchEnvelope } from "./a1-dispatch-authority";
import type { Binding, ExecutionGrantStore, GrantSql } from "./a1-execution-grant-store";
import { approvedContentDigest, approvedContentJson, validateApprovedContent } from "./a1-approved-content";

export type A1ExecutionMonitorRequest = Readonly<{
  binding: Binding; revision: number; nodeLeaseToken: string;
  envelope: A1DispatchEnvelope; signal?: AbortSignal;
}>;
type PolicyInput = Binding & { revision: number; inputHash: string; planJson: string; budgetJson: string };
/** Trusted injection for isolated validation; production callers omit this. */
export type A1ExecutionMonitorDependencies = {
  authority<T>(fn: (tx: GrantSql, store: Pick<ExecutionGrantStore, "holderStatus">) => Promise<T>): Promise<T>;
  assertFunded(tx: GrantSql, runId: string): Promise<void>;
  readPolicy(tx: GrantSql, input: PolicyInput): Promise<{ executionPolicyJson: string; executionPolicyDigest: string }>;
  now?: () => number;
  sleep?: (milliseconds: number, signal?: AbortSignal) => Promise<void>;
  pollMs?: number;
};

export class A1ExecutionMonitorUnknown extends Error {
  readonly code = "a1_execution_outcome_unknown";
  constructor(readonly reason: string) { super("a1_execution_outcome_unknown"); }
}
type Row = Record<string, unknown>;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
function milliseconds(value: unknown): number {
  if (typeof value === "number" || typeof value === "bigint") return Number(value);
  if (value instanceof Date || typeof value === "string") return new Date(value).getTime();
  return NaN;
}
function integer(value: unknown): number {
  const n = typeof value === "bigint" ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) ? n : NaN;
}
function same(row: Row, expected: Record<string, unknown>): boolean {
  return Object.entries(expected).every(([key, value]) =>
    (key === "epoch" || key === "revision" ? integer(row[key]) : row[key]) === value);
}
async function pause(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  await new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); signal?.removeEventListener("abort", done); resolve(); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
    if (signal?.aborted) done();
  });
}

/** Monitor receipt of an asynchronous 202; never renews guardian authority.
 * No trusted terminal-proof verifier exists yet, so this function cannot return
 * success, even if RPC or a local journal says completed. It waits while exact
 * authoritative execution is viable, then commits quarantine before throwing.
 */
export async function waitForA1Execution(request: A1ExecutionMonitorRequest,
  injected?: A1ExecutionMonitorDependencies): Promise<never> {
  const { binding: b, envelope: e, nodeLeaseToken, revision } = request;
  if (!nodeLeaseToken || !Number.isSafeInteger(revision) || revision < 1
      || !Number.isSafeInteger(e.expiresAt) || e.expiresAt < 0) {
    throw new A1ExecutionMonitorUnknown("monitor_binding_invalid");
  }
  const deps = injected ?? await productionDependencies();
  const now = deps.now ?? Date.now, sleep = deps.sleep ?? pause, poll = deps.pollMs ?? 250;
  if (!Number.isSafeInteger(poll) || poll < 1 || poll > 1000) throw new A1ExecutionMonitorUnknown("monitor_poll_invalid");
  const leaseHash = hash(nodeLeaseToken);
  let pinnedWallDeadline: number | undefined;
  let pinnedBootstrap: string | undefined;
  for (;;) {
    let outcome: { reason: string } | { waitUntil: number };
    try {
      outcome = await deps.authority(async (tx, store) => {
        // This write is deliberately first, sharing the same serialization as
        // claim, cancellation, funding and holderStatus transitions.
        await tx.execute("UPDATE AgentRun SET id=id WHERE id=?", b.runId);
        const quarantine = async (reason: string) => {
          // Do not manufacture a holder/lease for a never-claimed issued grant.
          // cancelPending is checked by claim before its first claimed UPDATE.
          await tx.execute(`UPDATE AgentExecutionGrant SET cancelPending=1
            WHERE runId=? AND revisionId=? AND dispatchId=? AND nodeLeaseHash=? AND state='issued'
              AND userId=? AND projectId=? AND approvedContentDigest=?`,
          b.runId,b.revisionId,e.dispatchId,leaseHash,b.userId,b.projectId,e.approvedContentDigest);
          await tx.execute(`UPDATE AgentExecutionGrant SET state='unknown',cancelPending=1
            WHERE runId=? AND revisionId=? AND dispatchId=? AND nodeLeaseHash=? AND state='claimed'
              AND executionId=? AND instance=? AND startNonce=? AND epoch=? AND userId=? AND projectId=? AND approvedContentDigest=?`,
          b.runId,b.revisionId,e.dispatchId,leaseHash,e.holder.executionId,e.holder.instance,e.holder.startNonce,e.holder.epoch,b.userId,b.projectId,e.approvedContentDigest);
          // A stale monitor must never overwrite the status of a new worker.
          await tx.execute(`UPDATE AgentRun SET status='execution_unknown'
            WHERE id=? AND userId=? AND projectId=? AND approvedPlanRevisionId=?
              AND workerLeaseToken=? AND status='running'
              AND EXISTS(SELECT 1 FROM AgentExecutionGrant g WHERE g.runId=AgentRun.id AND g.revisionId=?
                AND g.dispatchId=? AND g.nodeLeaseHash=? AND g.approvedContentDigest=? AND g.userId=? AND g.projectId=?
                AND (g.state='issued' OR (g.executionId=? AND g.instance=? AND g.startNonce=? AND g.epoch=?)))`,
          b.runId,b.userId,b.projectId,b.revisionId,nodeLeaseToken,b.revisionId,e.dispatchId,leaseHash,e.approvedContentDigest,b.userId,b.projectId,
          e.holder.executionId,e.holder.instance,e.holder.startNonce,e.holder.epoch);
          return { reason };
        };
        try {
          if(await readClosingSeal(tx,b.runId))return await quarantine("run_closing");
          let time = now();
          if (!Number.isSafeInteger(time) || time < 0) return await quarantine("clock_invalid");
          const runs = await tx.query<Row>(`SELECT r.id AS runId,r.userId,r.projectId,r.status,r.approvedPlanRevisionId,
            r.cancelRequestedAt,r.workerLeaseToken,r.workerLeaseUntil,r.startedAt,
            p.id AS revisionId,p.revision,p.inputHash,p.planJson,p.budgetJson
            FROM AgentRun r JOIN AgentPlanRevision p ON p.runId=r.id WHERE r.id=? AND p.id=?`,b.runId,b.revisionId);
          const grants = await tx.query<Row>("SELECT * FROM AgentExecutionGrant WHERE runId=? AND revisionId=?",b.runId,b.revisionId);
          const bindings = await tx.query<Row>("SELECT * FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=? AND revisionId=? AND dispatchId=?",b.runId,b.revisionId,e.dispatchId);
          if (runs.length !== 1 || grants.length !== 1 || bindings.length !== 1) return await quarantine("binding_missing");
          const run=runs[0], grant=grants[0];
          if (!same(run,{...b,revision}) || !same(grant,{...b,dispatchId:e.dispatchId,nodeLeaseHash:leaseHash,approvedContentDigest:e.approvedContentDigest})
              || !same(bindings[0],{...b,revision,dispatchId:e.dispatchId,...e.holder,requestDigest:e.requestDigest,approvedContentDigest:e.approvedContentDigest})) {
            return await quarantine("binding_changed");
          }
          if (request.signal?.aborted || run.cancelRequestedAt != null || integer(grant.cancelPending)!==0) return await quarantine("cancel_pending");
          if (run.status!=="running" || run.approvedPlanRevisionId!==b.revisionId || run.workerLeaseToken!==nodeLeaseToken
              || !(milliseconds(run.workerLeaseUntil)>time)) return await quarantine("node_authority_lost");
          const manifest=validateApprovedContent(JSON.parse(String(grant.manifestJson)));
          if (approvedContentJson(manifest)!==grant.manifestJson || approvedContentDigest(manifest)!==e.approvedContentDigest
              || !same(manifest,{...b,revision,inputHash:run.inputHash})) return await quarantine("manifest_changed");
          await deps.assertFunded(tx,b.runId);
          const policy=await deps.readPolicy(tx,{...b,revision,inputHash:String(run.inputHash),planJson:String(run.planJson),budgetJson:String(run.budgetJson)});
          time=now();
          if (!Number.isSafeInteger(time) || time<0) return await quarantine("clock_invalid");
          if (request.signal?.aborted) return await quarantine("cancel_pending");
          if (!(milliseconds(run.workerLeaseUntil)>time)) return await quarantine("node_authority_lost");
          const wall=JSON.parse(policy.executionPolicyJson)?.policy?.resources?.wall_seconds;
          const started=milliseconds(run.startedAt);
          if (policy.executionPolicyDigest!==manifest.executionPolicyDigest || !Number.isSafeInteger(wall) || wall<1 || wall>604800
              || !Number.isSafeInteger(started) || started<0 || started>time || !Number.isSafeInteger(started+wall*1000)) return await quarantine("execution_deadline_invalid");
          const wallDeadline=started+wall*1000;
          if (pinnedWallDeadline!==undefined && pinnedWallDeadline!==wallDeadline) return await quarantine("execution_deadline_changed");
          pinnedWallDeadline=wallDeadline;
          if (time>=wallDeadline) return await quarantine("execution_wall_expired");
          const boots=await tx.query<Row>("SELECT * FROM A1GuardianBootstrap WHERE dispatchId=?",e.dispatchId);
          if (grant.state==="issued") {
            if (boots.length || ["executionId","instance","startNonce","epoch","leaseUntil"].some(k=>grant[k]!==null)) return await quarantine("issued_binding_invalid");
            if (time>=e.expiresAt) return await quarantine("original_ticket_expired");
            return {waitUntil:Math.min(e.expiresAt,wallDeadline,milliseconds(run.workerLeaseUntil))};
          }
          if (grant.state!=="claimed" || !same(grant,{...e.holder})) return await quarantine("terminal_evidence_unavailable");
          if (boots.length!==1 || !same(boots[0],{dispatchId:e.dispatchId,...e.holder,requestDigest:e.requestDigest})
              || ![boots[0].guardianGeneration,boots[0].storageGeneration].every(v=>typeof v==="string" && /^[0-9a-f]{64}$/.test(v))) return await quarantine("bootstrap_missing_or_changed");
          const bootKey=String(boots[0].guardianGeneration)+":"+String(boots[0].storageGeneration);
          if (pinnedBootstrap!==undefined && pinnedBootstrap!==bootKey) return await quarantine("bootstrap_missing_or_changed");
          pinnedBootstrap=bootKey;
          // This may downgrade claimed->unknown. Returning a sentinel instead
          // of throwing is essential: the outer transaction must COMMIT it.
          const status=await store.holderStatus(b,{...e.holder},e.dispatchId);
          if (!status.authority || status.state!=="claimed" || status.cancelPending || status.leaseUntil===null) return await quarantine("holder_authority_lost");
          time=now();
          if (!Number.isSafeInteger(time) || time<0) return await quarantine("clock_invalid");
          if (request.signal?.aborted) return await quarantine("cancel_pending");
          if (time>=wallDeadline) return await quarantine("execution_wall_expired");
          if (time>=status.leaseUntil) return await quarantine("holder_authority_lost");
          if (!(milliseconds(run.workerLeaseUntil)>time)) return await quarantine("node_authority_lost");
          return {waitUntil:Math.min(status.leaseUntil,wallDeadline,milliseconds(run.workerLeaseUntil))};
        } catch {
          return await quarantine("authority_verification_failed");
        }
      });
    } catch {
      // Storage/commit failure cannot be represented as a committed denial.
      throw new A1ExecutionMonitorUnknown("authority_transaction_unavailable");
    }
    if ("reason" in outcome) throw new A1ExecutionMonitorUnknown(outcome.reason);
    await sleep(Math.max(1,Math.min(poll,outcome.waitUntil-now())),request.signal);
  }
}

async function productionDependencies(): Promise<A1ExecutionMonitorDependencies> {
  const [{withPrismaGrantAuthority,assertRuntimeGrantFunded},{readFrozenExecutionPolicySnapshot}]=await Promise.all([
    import("./a1-grant-authority"),import("./a1-execution-policy-snapshot")]);
  return {authority:withPrismaGrantAuthority,assertFunded:assertRuntimeGrantFunded,
    // The snapshot reader's existing signature is the broader store Authority,
    // but its implementation takes only these binding/plan/budget inputs and
    // rereads all approval, cancellation and model fields under this same lock.
    readPolicy:(tx,input)=>readFrozenExecutionPolicySnapshot(tx,input as Parameters<typeof readFrozenExecutionPolicySnapshot>[1])};
}
