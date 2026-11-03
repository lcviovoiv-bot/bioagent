/** Run-level durable closure candidate. A fence is NOT no-effect or money evidence.
 *
 * Caller must be the trusted worker/controller and own the transaction. This
 * module closes only the local database; old senders and external effects can
 * still be in flight. No RPC route or financial release is provided here.
 */
import { createHash } from "node:crypto";
import type { GrantSql } from "./a1-execution-grant-store";

export const PRESTART_FENCE_DDL = `CREATE TABLE IF NOT EXISTS RuntimePrestartFailureFence (
 runId TEXT NOT NULL PRIMARY KEY, fenceId TEXT NOT NULL UNIQUE,
 userId TEXT NOT NULL, projectId TEXT NOT NULL, leaseTokenHash TEXT NOT NULL,
 inventoryJson TEXT NOT NULL, inventoryDigest TEXT NOT NULL,
 reason TEXT NOT NULL CHECK(reason='prestart_failure'),
 createdAtMs BIGINT NOT NULL CHECK(typeof(createdAtMs)='integer' AND createdAtMs BETWEEN 0 AND 9007199254740991),
 protocol TEXT NOT NULL CHECK(protocol='runtime-prestart-fence-v1')
)`;
export const PRESTART_FENCE_TRIGGERS = [
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartFailureFence_no_update BEFORE UPDATE ON RuntimePrestartFailureFence BEGIN SELECT RAISE(ABORT,'prestart_fence_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartFailureFence_no_delete BEFORE DELETE ON RuntimePrestartFailureFence BEGIN SELECT RAISE(ABORT,'prestart_fence_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartFailureFence_no_replace BEFORE INSERT ON RuntimePrestartFailureFence WHEN EXISTS(SELECT 1 FROM RuntimePrestartFailureFence WHERE runId=NEW.runId OR fenceId=NEW.fenceId OR rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'prestart_fence_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartReceipt_no_insert BEFORE INSERT ON AgentModelRegistrationReceipt WHEN EXISTS(SELECT 1 FROM RuntimePrestartFailureFence WHERE runId=NEW.runId) OR EXISTS(SELECT 1 FROM AgentModelRegistrationReceipt r JOIN RuntimePrestartFailureFence f ON f.runId=r.runId WHERE r.receiptId=NEW.receiptId OR r.rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'prestart_run_closed'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartReceipt_no_update BEFORE UPDATE ON AgentModelRegistrationReceipt WHEN EXISTS(SELECT 1 FROM RuntimePrestartFailureFence WHERE runId=OLD.runId OR runId=NEW.runId) OR EXISTS(SELECT 1 FROM AgentModelRegistrationReceipt r JOIN RuntimePrestartFailureFence f ON f.runId=r.runId WHERE r.receiptId=NEW.receiptId AND r.rowid<>OLD.rowid) BEGIN SELECT RAISE(ABORT,'prestart_run_closed'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartReceipt_no_delete BEFORE DELETE ON AgentModelRegistrationReceipt WHEN EXISTS(SELECT 1 FROM RuntimePrestartFailureFence WHERE runId=OLD.runId) BEGIN SELECT RAISE(ABORT,'prestart_run_closed'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartGrant_no_insert BEFORE INSERT ON AgentExecutionGrant WHEN EXISTS(SELECT 1 FROM RuntimePrestartFailureFence WHERE runId=NEW.runId) OR EXISTS(SELECT 1 FROM AgentExecutionGrant g JOIN RuntimePrestartFailureFence f ON f.runId=g.runId WHERE (g.runId=NEW.runId AND g.revisionId=NEW.revisionId) OR g.rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'prestart_run_closed'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartGrant_no_expand BEFORE UPDATE ON AgentExecutionGrant WHEN EXISTS(SELECT 1 FROM RuntimePrestartFailureFence WHERE runId=OLD.runId OR runId=NEW.runId) AND (NEW.runId IS NOT OLD.runId OR NEW.revisionId IS NOT OLD.revisionId OR NEW.userId IS NOT OLD.userId OR NEW.projectId IS NOT OLD.projectId OR NEW.approvedContentDigest IS NOT OLD.approvedContentDigest OR NEW.manifestJson IS NOT OLD.manifestJson OR NEW.dispatchId IS NOT OLD.dispatchId OR NEW.nodeLeaseHash IS NOT OLD.nodeLeaseHash OR NEW.executionId IS NOT OLD.executionId OR NEW.instance IS NOT OLD.instance OR NEW.startNonce IS NOT OLD.startNonce OR NEW.epoch IS NOT OLD.epoch OR NEW.leaseUntil IS NOT OLD.leaseUntil OR NEW.cancelPending NOT IN (0,1) OR (OLD.cancelPending=1 AND NEW.cancelPending<>1) OR NOT (NEW.state=OLD.state OR (OLD.state='issued' AND NEW.state='terminal') OR (OLD.state='claimed' AND NEW.state IN ('unknown','terminal')) OR (OLD.state='unknown' AND NEW.state='terminal')) OR (NEW.terminalReason IS NOT OLD.terminalReason AND NOT (NEW.state='terminal' AND OLD.state<>'terminal' AND OLD.terminalReason IS NULL))) BEGIN SELECT RAISE(ABORT,'prestart_run_closed'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartGrant_no_delete BEFORE DELETE ON AgentExecutionGrant WHEN EXISTS(SELECT 1 FROM RuntimePrestartFailureFence WHERE runId=OLD.runId) BEGIN SELECT RAISE(ABORT,'prestart_run_closed'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartBinding_no_insert BEFORE INSERT ON RuntimeExecutionOutcomeDispatchBinding WHEN EXISTS(SELECT 1 FROM RuntimePrestartFailureFence WHERE runId=NEW.runId) OR EXISTS(SELECT 1 FROM RuntimeExecutionOutcomeDispatchBinding b JOIN RuntimePrestartFailureFence f ON f.runId=b.runId WHERE (b.runId=NEW.runId AND b.revisionId=NEW.revisionId AND b.dispatchId=NEW.dispatchId) OR b.rowid=NEW.rowid) BEGIN SELECT RAISE(ABORT,'prestart_run_closed'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartBinding_no_update BEFORE UPDATE ON RuntimeExecutionOutcomeDispatchBinding WHEN EXISTS(SELECT 1 FROM RuntimePrestartFailureFence WHERE runId=OLD.runId OR runId=NEW.runId) BEGIN SELECT RAISE(ABORT,'prestart_run_closed'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartBinding_no_delete BEFORE DELETE ON RuntimeExecutionOutcomeDispatchBinding WHEN EXISTS(SELECT 1 FROM RuntimePrestartFailureFence WHERE runId=OLD.runId) BEGIN SELECT RAISE(ABORT,'prestart_run_closed'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartReceipt_no_rowid_update BEFORE UPDATE ON AgentModelRegistrationReceipt WHEN NEW.rowid IS NOT OLD.rowid BEGIN SELECT RAISE(ABORT,'prestart_rowid_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartGrant_no_rowid_update BEFORE UPDATE ON AgentExecutionGrant WHEN NEW.rowid IS NOT OLD.rowid BEGIN SELECT RAISE(ABORT,'prestart_rowid_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimePrestartBinding_no_rowid_update BEFORE UPDATE ON RuntimeExecutionOutcomeDispatchBinding WHEN NEW.rowid IS NOT OLD.rowid BEGIN SELECT RAISE(ABORT,'prestart_rowid_immutable'); END`,
] as const;
const normalize=(s:string)=>s.replace(/\bIF\s+NOT\s+EXISTS\b/gi,"").replace(/\s+/g," ").trim().replace(/;$/,"");
export async function assertPrestartFenceSchema(tx:GrantSql):Promise<void> {
 const objects:[[string,string,string],...Array<[string,string,string]>]=[["table","RuntimePrestartFailureFence",PRESTART_FENCE_DDL],...PRESTART_FENCE_TRIGGERS.map(sql=>["trigger",sql.split(" ")[5],sql] as [string,string,string])];
 for(const [type,name,expected] of objects){
  const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",type,name);
  if(rows.length!==1||typeof rows[0].sql!=="string"||normalize(rows[0].sql)!==normalize(expected))throw new Error("prestart_fence_schema_not_ready");
 }
}
/** Checks presence without interpreting a row as financial or cleanup proof. */
export async function hasPrestartFence(tx:GrantSql,runId:string):Promise<boolean>{
 await assertPrestartFenceSchema(tx);
 return (await tx.query("SELECT runId FROM RuntimePrestartFailureFence WHERE runId=?",runId)).length!==0;
}
export async function assertNoPrestartFence(tx:GrantSql,runId:string):Promise<void>{
 if(await hasPrestartFence(tx,runId))throw new Error("a1_prestart_fenced");
}
/** Lock the run before sampling time for receipt consumption. Caller owns transaction. */
export async function lockLiveReceiptLease(tx:GrantSql,runId:string,workerLeaseToken:string,clock:()=>number=Date.now):Promise<void>{
 if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",runId)!==1)throw new Error("receipt_lease_invalid");
 const now=clock();if(!Number.isSafeInteger(now)||now<0)throw new Error("receipt_lease_invalid");
 if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=? AND workerLeaseToken=? AND status='running' AND cancelRequestedAt IS NULL AND workerLeaseUntil>?",runId,workerLeaseToken,now)!==1)throw new Error("receipt_lease_invalid");
}
/** Recheck after the gate and action: failure rolls back any receipt mutation. */
export async function withLiveReceiptLease<T>(tx:GrantSql,runId:string,workerLeaseToken:string,gate:()=>Promise<void>,action:()=>Promise<T>,clock:()=>number=Date.now):Promise<T>{
 let last=-1;const monotonicClock=()=>{const now=clock();if(!Number.isSafeInteger(now)||now<0||now<last)throw new Error("receipt_lease_invalid");last=now;return now;};
 await lockLiveReceiptLease(tx,runId,workerLeaseToken,monotonicClock);
 await gate();
 await lockLiveReceiptLease(tx,runId,workerLeaseToken,monotonicClock);
 const result=await action();
 await lockLiveReceiptLease(tx,runId,workerLeaseToken,monotonicClock);
 return result;
}
export type PrestartFenceInput={runId:string;userId:string;projectId:string;workerLeaseToken:string;fenceId:string};
const sha=(s:string)=>createHash("sha256").update(s,"utf8").digest("hex");
/** Caller owns one DB transaction; never call across unrelated transactions. */
export async function sealPrestartFailure(tx:GrantSql,input:PrestartFenceInput,clock:()=>number=Date.now):Promise<{fenceId:string;revokedReceipts:number;inventoryDigest:string;externalHighWater:"unknown";financialEvidence:false;hadUnresolvedExecution:boolean;replayed:boolean}>{
 const {runId,userId,projectId,workerLeaseToken,fenceId}=input;
 if(![runId,userId,projectId,workerLeaseToken].every(v=>typeof v==="string"&&v.length>0&&v.length<=256)||! /^[0-9a-f]{64}$/.test(fenceId))throw new Error("prestart_fence_invalid");
 if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=? AND userId=? AND projectId=?",runId,userId,projectId)!==1)throw new Error("prestart_run_not_authorized");
 await assertPrestartFenceSchema(tx);
 const tokenHash=sha(workerLeaseToken);
 const prior=await tx.query<{fenceId:string;userId:string;projectId:string;leaseTokenHash:string;inventoryJson:string;inventoryDigest:string}>("SELECT fenceId,userId,projectId,leaseTokenHash,inventoryJson,inventoryDigest FROM RuntimePrestartFailureFence WHERE runId=?",runId);
 if(prior.length){
  const row=prior[0];if(prior.length!==1||row.fenceId!==fenceId||row.userId!==userId||row.projectId!==projectId||row.leaseTokenHash!==tokenHash||sha(row.inventoryJson)!==row.inventoryDigest)throw new Error("prestart_fence_conflict");
  const saved=JSON.parse(row.inventoryJson);if(!Array.isArray(saved.receipts)||!Array.isArray(saved.grants)||!Array.isArray(saved.dispatches)||saved.externalHighWater!=="unknown"||saved.financialEvidence!==false||saved.outbox?.requestId!==fenceId)throw new Error("prestart_fence_corrupt");
  return {fenceId,revokedReceipts:saved.receipts.filter((r:{status:string})=>r.status!=="revoked").length,inventoryDigest:row.inventoryDigest,externalHighWater:"unknown",financialEvidence:false,hadUnresolvedExecution:saved.grants.length>0||saved.dispatches.length>0,replayed:true};
 }
 const nowMs=clock();
 if(!Number.isSafeInteger(nowMs)||nowMs<0)throw new Error("prestart_clock_invalid");
 const rows=await tx.query<{status:string;workerLeaseToken:string|null;workerLeaseUntil:number|bigint|null}>("SELECT status,workerLeaseToken,workerLeaseUntil FROM AgentRun WHERE id=? AND userId=? AND projectId=?",runId,userId,projectId);
 if(rows.length!==1||!["running","cancelling"].includes(rows[0].status)||rows[0].workerLeaseToken!==workerLeaseToken||rows[0].workerLeaseUntil===null||!Number.isSafeInteger(Number(rows[0].workerLeaseUntil))||Number(rows[0].workerLeaseUntil)<=nowMs)throw new Error("prestart_run_not_authorized");
 // Never fence a run whose financial close has already begun. Its existing
 // intent is an independent recovery obligation, not a no-effect witness.
 if((await tx.query("SELECT runId FROM RuntimeBillingCloseIntent WHERE runId=?",runId)).length)throw new Error("prestart_financial_close_exists");
 const receipts=await tx.query<{receiptId:string;revisionId:string;policyHash:string;status:string;receiptToken:string;consumedAt:number|bigint|null;reservedUntil:number|bigint|null}>("SELECT receiptId,revisionId,policyHash,status,receiptToken,consumedAt,reservedUntil FROM AgentModelRegistrationReceipt WHERE runId=? ORDER BY receiptId",runId);
 const grants=await tx.query<{revisionId:string;dispatchId:string;state:string}>("SELECT revisionId,dispatchId,state FROM AgentExecutionGrant WHERE runId=? ORDER BY revisionId",runId);
 const dispatches=await tx.query<{revisionId:string;dispatchId:string;executionId:string;epoch:number|bigint}>("SELECT revisionId,dispatchId,executionId,epoch FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=? ORDER BY dispatchId",runId);
 const stamp=(v:number|bigint|null)=>{if(v===null)return null;const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw new Error("prestart_inventory_invalid");return n;};
 const inventory={schema:1,runId,userId,projectId,receipts:receipts.map(r=>({receiptId:r.receiptId,revisionId:r.revisionId,policyHash:r.policyHash,status:r.status,tokenDigest:sha(r.receiptToken),consumedAtMs:stamp(r.consumedAt),reservedUntilMs:stamp(r.reservedUntil)})),grants,dispatches:dispatches.map(d=>({...d,epoch:stamp(d.epoch)})),externalHighWater:"unknown",financialEvidence:false,outbox:{protocol:"prestart-issuer-close-v1",requestId:fenceId,state:"pending"}};
 const inventoryJson=JSON.stringify(inventory),inventoryDigest=sha(inventoryJson);
 let lastClock=nowMs;const checkLeaseClock=()=>{const now=clock();if(!Number.isSafeInteger(now)||now<lastClock||now>=Number(rows[0].workerLeaseUntil))throw new Error("prestart_run_not_authorized");lastClock=now;return now;};
 checkLeaseClock();
 // Revoke before inserting the fence: receipt triggers then make all rows read-only.
 // The transaction must roll back as a unit; previously admitted effects stay unknown.
 const revokedReceipts=await tx.execute("UPDATE AgentModelRegistrationReceipt SET status='revoked',revokedAt=? WHERE runId=? AND status<>'revoked'",nowMs,runId);
 // Cut off previously issued local grants; claimed work is unknown, never proof of drain.
 await tx.execute("UPDATE AgentExecutionGrant SET state=CASE WHEN state='issued' THEN 'terminal' WHEN state='claimed' THEN 'unknown' ELSE state END, terminalReason=CASE WHEN state='issued' THEN 'prestart_fenced' ELSE terminalReason END, cancelPending=1 WHERE runId=? AND state IN ('issued','claimed','unknown')",runId);
 checkLeaseClock();
 await tx.execute("INSERT INTO RuntimePrestartFailureFence(runId,fenceId,userId,projectId,leaseTokenHash,inventoryJson,inventoryDigest,reason,createdAtMs,protocol) VALUES(?,?,?,?,?,?,?,'prestart_failure',?,'runtime-prestart-fence-v1')",runId,fenceId,userId,projectId,tokenHash,inventoryJson,inventoryDigest,nowMs);
 checkLeaseClock();
 return {fenceId,revokedReceipts,inventoryDigest,externalHighWater:"unknown",financialEvidence:false,hadUnresolvedExecution:grants.length>0||dispatches.length>0,replayed:false};
}
