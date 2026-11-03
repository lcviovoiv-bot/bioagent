import type {GrantSql} from "./a1-execution-grant-store";
import {assertNoRuntimeCloseIntent} from "./runtime-billing-close-intent";

export const PROVENANCE_DDL = `CREATE TABLE IF NOT EXISTS RuntimeExecutionProvenance (
 runId TEXT NOT NULL PRIMARY KEY, userId TEXT NOT NULL, projectId TEXT NOT NULL,
 protocol TEXT NOT NULL CHECK(protocol='dispatch-provenance-v1'),
 state TEXT NOT NULL CHECK(state IN ('pristine','started'))
)`;
export const PROVENANCE_TRIGGERS = [
  `CREATE TRIGGER IF NOT EXISTS RuntimeExecutionProvenance_no_delete BEFORE DELETE ON RuntimeExecutionProvenance BEGIN SELECT RAISE(ABORT,'provenance_no_delete'); END`,
  `CREATE TRIGGER IF NOT EXISTS RuntimeExecutionProvenance_no_replace BEFORE INSERT ON RuntimeExecutionProvenance WHEN EXISTS (SELECT 1 FROM RuntimeExecutionProvenance WHERE runId=NEW.runId) BEGIN SELECT RAISE(ABORT,'provenance_no_replace'); END`,
  `CREATE TRIGGER IF NOT EXISTS RuntimeExecutionProvenance_immutable BEFORE UPDATE ON RuntimeExecutionProvenance WHEN NEW.runId<>OLD.runId OR NEW.userId<>OLD.userId OR NEW.projectId<>OLD.projectId OR NEW.protocol<>OLD.protocol OR (OLD.state='started' AND NEW.state<>'started') BEGIN SELECT RAISE(ABORT,'provenance_immutable'); END`,
] as const;
const normalize=(s:string)=>s.replace(/\bIF\s+NOT\s+EXISTS\b/i,"").replace(/\s+/g," ").trim().replace(/;$/,"");
export async function assertProvenanceSchemaReady(tx:GrantSql):Promise<void>{
 const objects:[[string,string,string],...Array<[string,string,string]>]=[["table","RuntimeExecutionProvenance",PROVENANCE_DDL],...PROVENANCE_TRIGGERS.map(x=>["trigger",x.split(" ")[5],x] as [string,string,string])];
 for(const [type,name,ddl] of objects){const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",type,name);if(rows.length!==1 || !rows[0].sql || normalize(rows[0].sql)!==normalize(ddl))throw Error("provenance_schema_not_ready");}
}
/** Only for use immediately after INSERT of a newly created AgentRun in the same transaction. */
export async function insertNewRunProvenance(tx:GrantSql,run:{id:string;userId:string;projectId:string}):Promise<void>{
 await assertProvenanceSchemaReady(tx);
 await tx.execute("INSERT INTO RuntimeExecutionProvenance(runId,userId,projectId,protocol,state) VALUES (?,?,?,'dispatch-provenance-v1','pristine')",run.id,run.userId,run.projectId);
}
type Run={id:string;userId:string;projectId:string;status:string;cancelRequestedAt:unknown;workerLeaseToken:string|null;workerLeaseUntil:Date|string|number|bigint|null;jobId:string;billId:string};
function time(value:Run["workerLeaseUntil"]):number{return typeof value==="number"||typeof value==="bigint"?Number(value):value==null?NaN:new Date(value).getTime();}
async function validated(tx:GrantSql,runId:string):Promise<{run:Run;state:string}>{
 const count=await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",runId);if(count!==1)throw Error("provenance_run_missing");
 await assertProvenanceSchemaReady(tx);
 const rows=await tx.query<Run>(`SELECT r.id,r.userId,r.projectId,r.status,r.cancelRequestedAt,r.workerLeaseToken,r.workerLeaseUntil,j.id AS jobId,b.id AS billId
 FROM AgentRun r JOIN Job j ON j.id=r.billingJobId JOIN TaskBill b ON b.jobId=j.id
 WHERE r.id=? AND j.userId=r.userId AND j.projectId=r.projectId AND b.userId=r.userId AND j.adapter='agent-runtime' AND j.externalId=('agent-runtime:'||r.id) AND b.status='running'`,runId);
 if(rows.length!==1)throw Error("provenance_binding_invalid");
 const run=rows[0];await assertNoRuntimeCloseIntent(tx,{runId:run.id,jobId:run.jobId,billId:run.billId});
 const marker=await tx.query<{userId:string;projectId:string;protocol:string;state:string}>("SELECT userId,projectId,protocol,state FROM RuntimeExecutionProvenance WHERE runId=?",runId);
 if(marker.length!==1 || marker[0].userId!==run.userId || marker[0].projectId!==run.projectId || marker[0].protocol!=="dispatch-provenance-v1" || !["pristine","started"].includes(marker[0].state))throw Error("provenance_missing_or_invalid");
 return {run,state:marker[0].state};
}
/** Run inside the caller's writer transaction; commits must complete before any effect. */
export async function markRuntimeStarted(tx:GrantSql,runId:string,expectedLease:string,now:number):Promise<void>{
 const {run,state}=await validated(tx,runId);
 if(!Number.isSafeInteger(now) || !expectedLease || run.status!=="running" || run.cancelRequestedAt!=null || run.workerLeaseToken!==expectedLease || !(time(run.workerLeaseUntil)>now))throw Error("provenance_lease_invalid");
 if(state==="pristine")await tx.execute("UPDATE RuntimeExecutionProvenance SET state='started' WHERE runId=? AND state='pristine'",runId);
}
/** Unknown recovery has no lease and must never manufacture a started marker. */
export async function assertStartedRecovery(tx:GrantSql,runId:string):Promise<void>{
 const {run,state}=await validated(tx,runId);
 if(run.status!=="execution_unknown" || state!=="started")throw Error("provenance_recovery_denied");
}
