import { resolveFundingContext } from "./runtime-funding-context";
import { readFundingOrigin, readFundingDecision } from "./runtime-funding-origin";
import { readProductionFundingAuthority } from "./runtime-funding-authority";
import { assertNoRuntimeCloseIntent } from "./runtime-billing-close-intent";
import { prisma } from "@/lib/db";
import { createApprovedContentResolver } from "./a1-approved-content-resolver";
import { readFrozenExecutionPolicySnapshot } from "./a1-execution-policy-snapshot";
import { hashRunSpecRecords } from "./run-spec";
import { verifyA1ModelPolicy } from "./a1-model-policy";
import { ExecutionGrantStore, type GrantDatabase, type GrantSql } from "./a1-execution-grant-store";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";

/** Real database snapshot/input/model verification. No caller-supplied manifest authority. */
export function createRuntimeGrantStore(db: GrantDatabase, now: () => number = Date.now): ExecutionGrantStore {
  return new ExecutionGrantStore(db, createApprovedContentResolver({
    readSnapshot: readFrozenExecutionPolicySnapshot, hashRunSpecRecords, verifyA1ModelPolicy,
  }), now);
}
/** The caller's FIRST SQL statement must acquire its run write lock before any authority read.
 * Store operations reuse this exact transaction, never a second/nested Prisma transaction.
 * The store capability cannot be reused after this callback or used concurrently. */
export async function withPrismaGrantAuthority<T>(fn: (tx: GrantSql, store: ExecutionGrantStore) => Promise<T>): Promise<T> {
  return prisma.$transaction(async client => {
    let active = true, busy = false;
    const tx: GrantSql = {
      execute: (sql,...values) => client.$executeRawUnsafe(sql,...values),
      query: <R>(sql:string,...values:(string|number|null)[]) => client.$queryRawUnsafe<R[]>(sql,...values),
    };
    const db: GrantDatabase = { transaction: async operation => {
      if (!active || busy) throw Error("grant_transaction_scope_invalid");
      busy = true;
      try { return await operation(tx); } finally { busy = false; }
    } };
    try { return await fn(tx,createRuntimeGrantStore(db)); } finally { active = false; }
  });
}

/** Must execute in the same writer transaction as issue/claim/renew/status. A previous worker
 * preflight cannot authorize a later operation after epoch quarantine or funding changes. */
export async function assertRuntimeGrantFunded(tx: GrantSql, runId: string): Promise<void> {
  if (await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",runId) !== 1) throw Error("runtime_financial_binding_required");
  const rows=await tx.query<{userId:string;projectId:string;jobId:string;billId:string;frozenFen:number|bigint;workflowMetaJson:string}>(
    `SELECT r.userId,r.projectId,j.id AS jobId,b.id AS billId,b.frozenFen,j.workflowMetaJson
     FROM AgentRun r JOIN Job j ON j.id=r.billingJobId JOIN TaskBill b ON b.jobId=j.id
     WHERE r.id=? AND j.userId=r.userId AND j.projectId=r.projectId
       AND j.adapter='agent-runtime' AND j.externalId=('agent-runtime:'||r.id)
       AND b.userId=r.userId AND b.status='running' AND b.billingAuthority='local' AND b.controlBillId=''`,runId);
  if(rows.length===1){
    const row=rows[0],amount=Number(row.frozenFen);
    let metadata:unknown;try{metadata=JSON.parse(row.workflowMetaJson);}catch{throw Error("runtime_financial_binding_required");}
    if(!metadata||typeof metadata!=="object"||Array.isArray(metadata)
      ||(metadata as Record<string,unknown>).agentRuntimeRunId!==runId||(metadata as Record<string,unknown>).billingAuthority!=="local"
      ||!Number.isSafeInteger(amount)||amount<1)throw Error("runtime_financial_binding_required");
    await assertNoRuntimeCloseIntent(tx,{runId,jobId:row.jobId,billId:row.billId});
    const context=await resolveFundingContext({runId,userId:row.userId,projectId:row.projectId}, tx.query);
    const origin=await readFundingOrigin(tx,runId,context.options);
    if(origin.epochId!==context.epochId||origin.jobId!==row.jobId)throw Error("runtime_funding_epoch_mismatch");
    // This reader validates the test-verifier-authorized epoch, decision digest and exact bill/freeze-ledger references.
    const decision=await readFundingDecision(tx,runId,context.options);
    if(!decision||decision.kind!=="local_freeze"||decision.billId!==row.billId||decision.amountFen!==amount)throw Error("runtime_financial_binding_required");
    return;
  }
  // Biomni parity (WP2-3): upstream Biomni has no wallet and no pre-freeze, so a
  // biomni-gated run is funded as metered usage with no freeze decision. The
  // authority below binds to THIS TURN — the exact AgentRun row, its
  // billingJobId and that job's zero-frozen usage bill — never to an approved
  // plan snapshot or a plan id. The gate is the usage-funded bill mirror plus
  // the exact job/run binding, the same gate assertRuntimeFunded applies before
  // the worker starts. No KMS rule is relaxed: grants/tickets still carry their
  // signed dispatch identity through the unchanged ticket/KMS paths below.
  if(a1GateMode()!=="biomni")throw Error("runtime_financial_binding_required");
  const usage=await tx.query<{userId:string;projectId:string;jobId:string;billId:string;frozenFen:number|bigint;workflowMetaJson:string}>(
    `SELECT r.userId,r.projectId,j.id AS jobId,b.id AS billId,b.frozenFen,j.workflowMetaJson
     FROM AgentRun r JOIN Job j ON j.id=r.billingJobId JOIN TaskBill b ON b.jobId=j.id
     WHERE r.id=? AND j.userId=r.userId AND j.projectId=r.projectId
       AND j.adapter='agent-runtime' AND j.externalId=('agent-runtime:'||r.id)
       AND b.userId=r.userId AND b.status='running' AND b.billingAuthority='usage' AND b.frozenFen=0`,runId);
  if(usage.length!==1)throw Error("runtime_financial_binding_required");
  const row=usage[0];
  let metadata:unknown;try{metadata=JSON.parse(row.workflowMetaJson);}catch{throw Error("runtime_financial_binding_required");}
  if(!metadata||typeof metadata!=="object"||Array.isArray(metadata)
    ||(metadata as Record<string,unknown>).agentRuntimeRunId!==runId
    ||(metadata as Record<string,unknown>).billingAuthority!=="usage"
    ||(metadata as Record<string,unknown>).controlBilled===true
    ||(metadata as Record<string,unknown>).controlBillId)throw Error("runtime_financial_binding_required");
  await assertNoRuntimeCloseIntent(tx,{runId,jobId:row.jobId,billId:row.billId});
  // A usage-funded run owns no funding origin (nothing was ever frozen), so the
  // epoch binds only on deployments that publish funding pins. Where those pins
  // are absent — the Biomni-parity deployment — there is no epoch that could be
  // quarantined and no origin that could match, and demanding one refused every
  // tool call. Pins present still fail closed exactly as before.
  if(readProductionFundingAuthority()===null)return;
  const context=await resolveFundingContext({runId,userId:row.userId,projectId:row.projectId}, tx.query);
  const origin=await readFundingOrigin(tx,runId,context.options);
  if(origin.epochId!==context.epochId||origin.jobId!==row.jobId)throw Error("runtime_funding_epoch_mismatch");
}
