import type { GrantSql, PrismaGrantTransaction } from "./a1-execution-grant-store";
import { assertNoRuntimeCloseIntent, prepareRuntimeClose, type CloseIntent } from "./runtime-billing-close-intent";

export function closeGrantSql(tx: PrismaGrantTransaction): GrantSql {
  return {execute:(sql,...values)=>tx.$executeRawUnsafe(sql,...values),query:<T>(sql:string,...values:(string|number|null)[])=>tx.$queryRawUnsafe<T[]>(sql,...values)};
}

/** Ordinary jobs retain their old path. Ambiguous runtime ownership never does.
 * Caller owns this transaction; the first write serializes binding and close. */
async function runtimeBindingForJob(tx:GrantSql,jobId:string):Promise<{runId:string;jobId:string;billId?:string}|null> {
  if(await tx.execute("UPDATE Job SET id=id WHERE id=?",jobId)!==1) throw new Error("close_job_missing");
  const [job]=await tx.query<{userId:string;projectId:string;planId:string|null;adapter:string;externalId:string|null;workflowMetaJson:string}>("SELECT userId,projectId,planId,adapter,externalId,workflowMetaJson FROM Job WHERE id=?",jobId);
  const runs=await tx.query<{id:string;userId:string;projectId:string;planId:string|null}>("SELECT id,userId,projectId,planId FROM AgentRun WHERE billingJobId=?",jobId);
  let meta: Record<string,unknown>;
  try { meta=JSON.parse(job.workflowMetaJson || "{}"); } catch { throw new Error("close_job_binding_unknown"); }
  if(!meta || typeof meta!=="object" || Array.isArray(meta)) throw new Error("close_job_binding_unknown");
  const hinted=job.adapter==="agent-runtime" || job.externalId?.startsWith("agent-runtime:") || !!meta.agentRuntimeRunId;
  if(!runs.length && !hinted) return null;
  if(runs.length!==1) throw new Error("close_runtime_binding_unknown");
  const run=runs[0];
  if(job.adapter!=="agent-runtime" || job.externalId!==`agent-runtime:${run.id}` || job.userId!==run.userId || job.projectId!==run.projectId || job.planId!==run.planId) throw new Error("close_runtime_binding_unknown");
  const bills=await tx.query<{id:string;userId:string}>("SELECT id,userId FROM TaskBill WHERE jobId=?",jobId);
  if(bills.length>1 || (bills.length===1 && bills[0].userId!==run.userId)) throw new Error("close_runtime_binding_unknown");
  return {runId:run.id,jobId,...(bills[0]?{billId:bills[0].id}:{})};
}

export async function assertJobRuntimeFundingOpen(tx:GrantSql,jobId:string):Promise<boolean> {
  const binding=await runtimeBindingForJob(tx,jobId);
  if(!binding) return false;
  await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",binding.runId);
  await assertNoRuntimeCloseIntent(tx,binding);
  return true;
}

export async function prepareJobRuntimeClose(tx: GrantSql, jobId: string): Promise<CloseIntent|null> {
  const binding=await runtimeBindingForJob(tx,jobId);
  if(!binding) return null;
  const intent=await prepareRuntimeClose(tx,binding.runId);
  if(intent.jobId!==jobId) throw new Error("close_runtime_binding_unknown");
  return intent;
}

/** Runs inside the very transaction that mutates the local wallet. */
export async function guardRuntimeWalletClose(tx: GrantSql, billId:string, amount:number, mode:"settle"|"forfeit"):Promise<CloseIntent|null> {
  if(await tx.execute("UPDATE TaskBill SET id=id WHERE id=?",billId)!==1) throw new Error("bill missing");
  const [bill]=await tx.query<{jobId:string}>("SELECT jobId FROM TaskBill WHERE id=?",billId);
  const intent=await prepareJobRuntimeClose(tx,bill.jobId);
  if(intent && (intent.billId!==billId || intent.authority!=="local" || intent.actualFen!==amount || intent.mode!==mode)) throw new Error("runtime_close_payload_mismatch");
  return intent;
}
