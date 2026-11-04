import { assertDispatchNotClosing } from "./a1-closing-seal-schema";
import { createHash } from "node:crypto";
import type { GrantSql } from "./a1-execution-grant-store";
import { assertEffectContextBinding, STARTED_EFFECT_DDL, STARTED_EFFECT_TRIGGERS, type EffectContext } from "./a1-effect-admission";
import { approvedContentDigest, approvedContentJson, validateApprovedContent } from "./a1-approved-content";
import { readFrozenExecutionPolicySnapshot } from "./a1-execution-policy-snapshot";

export type ExecCommand={operationId:string;phase:"docker_exec";slot:string;sequence:number;payloadDigest:string;containerId:string;daemonId:string;language:"python"|"bash"|"r";sourceSha256:string;maxRuntimeMs:number};
/** One dispatch may admit at most this many exec frames: the A1ExecAdmission
 *  table CHECK (sequence BETWEEN 1 AND 100) and the guardian fence ceiling.
 *  A run budget may be larger (biomni freezes 500), so limits() clamps to this. */
export const EXEC_SEQUENCE_CEILING=100;
export const EXEC_ADMISSION_DDL=`CREATE TABLE A1ExecAdmission (
 dispatchId TEXT NOT NULL, sequence INTEGER NOT NULL CHECK(typeof(sequence)='integer' AND sequence BETWEEN 1 AND 100),
 operationId TEXT NOT NULL UNIQUE, slot TEXT NOT NULL CHECK(slot=('tool:'||sequence)), payloadDigest TEXT NOT NULL CHECK(length(payloadDigest)=64 AND payloadDigest NOT GLOB '*[^0-9a-f]*'),
 containerId TEXT NOT NULL CHECK(length(containerId)=64 AND containerId NOT GLOB '*[^0-9a-f]*'), daemonId TEXT NOT NULL, language TEXT NOT NULL CHECK(language IN ('python','bash','r')),
 sourceSha256 TEXT NOT NULL CHECK(length(sourceSha256)=64 AND sourceSha256 NOT GLOB '*[^0-9a-f]*'), maxRuntimeMs BIGINT NOT NULL CHECK(typeof(maxRuntimeMs)='integer' AND maxRuntimeMs BETWEEN 1 AND 604800000),
 admittedAtMs BIGINT NOT NULL CHECK(typeof(admittedAtMs)='integer' AND admittedAtMs BETWEEN 0 AND 9007199254740991), deadlineMs BIGINT NOT NULL CHECK(typeof(deadlineMs)='integer' AND deadlineMs BETWEEN 0 AND 9007199254740991 AND deadlineMs>admittedAtMs AND deadlineMs-admittedAtMs<=2000),
 state TEXT NOT NULL CHECK(state IN ('admitted','finished','unknown')), responseDigest TEXT,
 PRIMARY KEY(dispatchId,sequence), UNIQUE(dispatchId,slot),
 CHECK((state='finished' AND responseDigest IS NOT NULL AND length(responseDigest)=64 AND responseDigest NOT GLOB '*[^0-9a-f]*') OR (state<>'finished' AND responseDigest IS NULL))
)`;
export const EXEC_ADMISSION_TRIGGERS=[
 `CREATE TRIGGER A1ExecAdmission_immutable BEFORE UPDATE ON A1ExecAdmission WHEN OLD.state<>'admitted' OR NEW.state NOT IN ('finished','unknown') OR NEW.dispatchId IS NOT OLD.dispatchId OR NEW.sequence IS NOT OLD.sequence OR NEW.operationId IS NOT OLD.operationId OR NEW.slot IS NOT OLD.slot OR NEW.payloadDigest IS NOT OLD.payloadDigest OR NEW.containerId IS NOT OLD.containerId OR NEW.daemonId IS NOT OLD.daemonId OR NEW.language IS NOT OLD.language OR NEW.sourceSha256 IS NOT OLD.sourceSha256 OR NEW.maxRuntimeMs IS NOT OLD.maxRuntimeMs OR NEW.admittedAtMs IS NOT OLD.admittedAtMs OR NEW.deadlineMs IS NOT OLD.deadlineMs BEGIN SELECT RAISE(ABORT,'exec_admission_immutable'); END`,
 `CREATE TRIGGER A1ExecAdmission_no_delete BEFORE DELETE ON A1ExecAdmission BEGIN SELECT RAISE(ABORT,'exec_admission_immutable'); END`,
 `CREATE TRIGGER A1ExecAdmission_no_replace BEFORE INSERT ON A1ExecAdmission WHEN EXISTS(SELECT 1 FROM A1ExecAdmission WHERE (dispatchId=NEW.dispatchId AND (sequence=NEW.sequence OR slot=NEW.slot)) OR operationId=NEW.operationId) BEGIN SELECT RAISE(ABORT,'exec_admission_immutable'); END`,
] as const;
const sha=(s:string)=>createHash("sha256").update(s).digest("hex");
const hex=/^[a-f0-9]{64}$/;
const norm=(s:string)=>s.replace(/\bIF\s+NOT\s+EXISTS\b/gi,"").replace(/\s+/g," ").trim().replace(/;$/,"");
function valid(v:ExecCommand){
 if(v.phase!=="docker_exec"||!Number.isSafeInteger(v.sequence)||v.sequence<1||v.sequence>100||v.slot!==`tool:${v.sequence}`
  ||![v.operationId,v.payloadDigest,v.containerId,v.sourceSha256].every(x=>typeof x==="string"&&hex.test(x))
  ||!Number.isSafeInteger(v.maxRuntimeMs)||v.maxRuntimeMs<1||v.maxRuntimeMs>604800000
  ||!["python","bash","r"].includes(v.language)||!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/.test(v.daemonId))throw Error("exec_command_invalid");
 const digest=sha(JSON.stringify({language:v.language,maxRuntimeMs:v.maxRuntimeMs,sourceSha256:v.sourceSha256}));
 if(digest!==v.payloadDigest)throw Error("exec_payload_digest_invalid");
}
async function ready(tx:GrantSql,c:EffectContext,observation=false){
 await assertEffectContextBinding(tx,c,observation);
 for(const [type,name,sql] of [["table","A1StartedEffect",STARTED_EFFECT_DDL],["table","A1ExecAdmission",EXEC_ADMISSION_DDL],...STARTED_EFFECT_TRIGGERS.map(sql=>["trigger",sql.split(" ")[2],sql]),...EXEC_ADMISSION_TRIGGERS.map(sql=>["trigger",sql.split(" ")[2],sql])]){
  const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",type,name);
  if(rows.length!==1||norm(rows[0].sql)!==norm(sql))throw Error("exec_admission_schema_not_ready");
 }
}
function matches(row:Record<string,unknown>,command:ExecCommand){
 return Object.entries(command).filter(([key])=>key!=="phase").every(([key,value])=>(key==="sequence"||key==="maxRuntimeMs"?Number(row[key]):row[key])===value);
}
async function limits(tx:GrantSql,c:EffectContext){
 const rows=await tx.query<{manifestJson:string;approvedContentDigest:string;planJson:string;budgetJson:string;startedAt:number|bigint;workerLeaseUntil:number|bigint}>(`SELECT g.manifestJson,g.approvedContentDigest,p.planJson,p.budgetJson,r.startedAt,r.workerLeaseUntil FROM AgentExecutionGrant g JOIN AgentPlanRevision p ON p.id=g.revisionId JOIN AgentRun r ON r.id=g.runId WHERE g.dispatchId=?`,c.dispatchId);
 if(rows.length!==1)throw Error("exec_approval_missing");const row=rows[0];
 const m=validateApprovedContent(JSON.parse(row.manifestJson));
 if(approvedContentJson(m)!==row.manifestJson||approvedContentDigest(m)!==row.approvedContentDigest)throw Error("exec_manifest_invalid");
 const snapshot=await readFrozenExecutionPolicySnapshot(tx,{...m,planJson:row.planJson,budgetJson:row.budgetJson});
 if(snapshot.executionPolicyDigest!==m.executionPolicyDigest)throw Error("exec_policy_invalid");
 const policy=JSON.parse(snapshot.executionPolicyJson),budget=JSON.parse(snapshot.approvedBudgetJson),plan=JSON.parse(snapshot.approvedPlanJson);
 const started=Number(row.startedAt),wall=policy.policy.resources.wall_seconds,perCall=plan.timeSec*1000;
 // A run budget may exceed one dispatch's frame ceiling (biomni freezes 500
 // tool calls) while A1ExecAdmission's table CHECK still bounds sequence<=100.
 // Clamp instead of rejecting so a large run can start; the 101st frame is
 // refused by exec_sequence_unavailable, never silently admitted.
 const maxCalls=Math.min(budget.maxToolCalls,EXEC_SEQUENCE_CEILING);
 if(row.startedAt===null||!Number.isSafeInteger(started)||started<0||!Number.isSafeInteger(wall)||wall<1||!Number.isSafeInteger(perCall)||perCall<1||!Number.isSafeInteger(maxCalls)||maxCalls<1||maxCalls>EXEC_SEQUENCE_CEILING)throw Error("exec_limits_invalid");
 return {wallDeadline:started+wall*1000,nodeLeaseUntil:Number(row.workerLeaseUntil),perCall,maxCalls};
}
/** A permit authorizes only one send transition. It is never an execution result. */
export async function admitExecFrame(tx:GrantSql,c:EffectContext,command:ExecCommand){
 valid(command);await ready(tx,c);await assertDispatchNotClosing(tx,c.dispatchId);
 const started=await tx.query<{containerId:string;daemonId:string}>("SELECT containerId,daemonId FROM A1StartedEffect WHERE dispatchId=?",c.dispatchId);
 if(started.length!==1||started[0].containerId!==command.containerId||started[0].daemonId!==command.daemonId)throw Error("exec_start_unconfirmed");
 const bounds=await limits(tx,c),now=Date.now();
 if(!Number.isSafeInteger(now)||now<c.now||now>=c.leaseUntil||now>=bounds.nodeLeaseUntil||now>=bounds.wallDeadline)throw Error("exec_deadline_expired");
 const rows=await tx.query<Record<string,unknown>>("SELECT * FROM A1ExecAdmission WHERE dispatchId=? ORDER BY sequence",c.dispatchId);
 const existing=rows.find(row=>Number(row.sequence)===command.sequence);
 const response=(action:string,deadlineMs:number)=>({schema:1,action,dispatchId:c.dispatchId,guardianGeneration:c.guardianGeneration,storageGeneration:c.storageGeneration,...command,serverNowMs:now,deadlineMs});
 if(existing){if(!matches(existing,command))throw Error("exec_slot_conflict");return response("reconcile",Number(existing.deadlineMs));}
 if(rows.some(row=>row.state!=="finished")||rows.some((row,index)=>Number(row.sequence)!==index+1)||command.sequence!==rows.length+1||command.sequence>bounds.maxCalls)throw Error("exec_sequence_unavailable");
 if(command.maxRuntimeMs>bounds.perCall||command.maxRuntimeMs>bounds.wallDeadline-now)throw Error("exec_runtime_exceeds_approval");
 const deadlineMs=Math.min(c.leaseUntil,bounds.nodeLeaseUntil,bounds.wallDeadline,now+2000);
 await tx.execute("INSERT INTO A1ExecAdmission VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'admitted',NULL)",c.dispatchId,command.sequence,command.operationId,command.slot,command.payloadDigest,command.containerId,command.daemonId,command.language,command.sourceSha256,command.maxRuntimeMs,now,deadlineMs);
 return response("admit",deadlineMs);
}
/** A finished frame advances the tool sequence only, never cleanup/usage/settlement. */
export async function reportExecFrame(tx:GrantSql,c:EffectContext,command:ExecCommand,observation:"finished"|"unknown",responseDigest:string|null){
 valid(command);await ready(tx,c,true);
 if(!["finished","unknown"].includes(observation)||(observation==="finished"?typeof responseDigest!=="string"||!hex.test(responseDigest):responseDigest!==null))throw Error("exec_report_invalid");
 const rows=await tx.query<Record<string,unknown>>("SELECT * FROM A1ExecAdmission WHERE dispatchId=? AND sequence=?",c.dispatchId,command.sequence);
 if(rows.length!==1||!matches(rows[0],command))throw Error("exec_report_conflict");
 if(rows[0].state!=="admitted"){
  if(rows[0].state!==observation||rows[0].responseDigest!==responseDigest)throw Error("exec_report_conflict");
 }else await tx.execute("UPDATE A1ExecAdmission SET state=?,responseDigest=? WHERE dispatchId=? AND sequence=? AND state='admitted'",observation,responseDigest,c.dispatchId,command.sequence);
 if(observation==="unknown")await tx.execute("UPDATE AgentExecutionGrant SET state='unknown',cancelPending=1 WHERE dispatchId=? AND state='claimed' AND executionId=? AND instance=? AND startNonce=? AND epoch=?",c.dispatchId,c.executionId,c.instance,c.startNonce,c.epoch);
 return {schema:1,action:"recorded",dispatchId:c.dispatchId,operationId:command.operationId,slot:command.slot,sequence:command.sequence,observation};
}
