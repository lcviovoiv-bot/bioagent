import { createHash,randomBytes } from "node:crypto";
import type { GrantSql } from "./a1-execution-grant-store";
import { readClosingSeal, closingBindingFields, closingCanonical } from "./a1-closing-seal-schema";
import { assertGrantSchemaReady } from "./a1-execution-grant-schema";
import { assertExecutionOutcomeSchemaReady } from "./runtime-execution-outcome-store";
import { assertGuardianBootstrapSchema } from "./a1-guardian-bootstrap";
import { EFFECT_ADMISSION_DDL,EFFECT_ADMISSION_TRIGGERS,STARTED_EFFECT_DDL,STARTED_EFFECT_TRIGGERS } from "./a1-effect-admission";
import { EXEC_ADMISSION_DDL,EXEC_ADMISSION_TRIGGERS } from "./a1-exec-admission";
import { assertModelRegistrationSchema } from "./a1-model-registration-store";
export type ClosingReason="guardian_stop"|"authority_lost"|"reconcile_required";
export { closingBindingFields, closingCanonical } from "./a1-closing-seal-schema";
const digest=(v:string)=>createHash("sha256").update(v).digest("hex");
const norm=(s:string)=>s.replace(/\bIF\s+NOT\s+EXISTS\b/gi,"").replace(/\s+/g," ").trim().replace(/;$/,"");
async function inventory(tx:GrantSql,runId:string){
 await assertGrantSchemaReady(tx);await assertExecutionOutcomeSchemaReady(tx);await assertGuardianBootstrapSchema(tx);await assertModelRegistrationSchema(tx);
 for(const [name,ddl,triggers] of [["A1EffectAdmission",EFFECT_ADMISSION_DDL,EFFECT_ADMISSION_TRIGGERS],["A1StartedEffect",STARTED_EFFECT_DDL,STARTED_EFFECT_TRIGGERS],["A1ExecAdmission",EXEC_ADMISSION_DDL,EXEC_ADMISSION_TRIGGERS]] as const){
  for(const [type,key,sql] of [["table",name,ddl],...triggers.map(sql=>["trigger",sql.split(" ")[2],sql])]){
   const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",type,key);
   if(rows.length!==1||norm(rows[0].sql)!==norm(sql))throw Error("closing_inventory_schema_not_ready");
  }
 }
 const dispatches=await tx.query<Record<string,unknown>>("SELECT * FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=? ORDER BY revisionId,dispatchId",runId);
 const grants=await tx.query<Record<string,unknown>>("SELECT runId,revisionId,userId,projectId,dispatchId,approvedContentDigest,state,executionId,instance,startNonce,epoch,leaseUntil,cancelPending FROM AgentExecutionGrant WHERE runId=? ORDER BY revisionId,dispatchId",runId);
 const rows=async(table:string,order:string)=>tx.query<Record<string,unknown>>(`SELECT x.* FROM ${table} x JOIN RuntimeExecutionOutcomeDispatchBinding d ON d.dispatchId=x.dispatchId WHERE d.runId=? ORDER BY ${order}`,runId);
 const bootstraps=await rows("A1GuardianBootstrap","x.dispatchId"),docker=await rows("A1EffectAdmission","x.dispatchId,x.phase"),started=await rows("A1StartedEffect","x.dispatchId"),exec=await rows("A1ExecAdmission","x.dispatchId,x.sequence");
 const registrations=await tx.query<Record<string,unknown>>("SELECT * FROM A1ModelRegistration WHERE runId=? OR dispatchId IN (SELECT dispatchId FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=?) ORDER BY dispatchId",runId,runId);
 const model=dispatches.map(d=>({dispatchId:d.dispatchId,state:registrations.some(r=>r.dispatchId===d.dispatchId)?"registered_external_highwater_unknown":"unregistered_external_highwater_unknown",admittedOperationIds:null,externalHighWaterComplete:false}));
 // Full immutable rows/IDs, not counts alone; preserve unknown/admitted states and old revisions.
 return {schema:1,runId,dispatches,grants,bootstraps,docker,started,exec,registrations,model,
  counts:{dispatches:dispatches.length,docker:docker.length,exec:exec.length,registrations:registrations.length},
  externalModelHighWater:"unknown",completeExternalObligations:false,cleanupAccepted:false,financialAccepted:false};
}
/** Caller holds run write lock and has authenticated complete immutable dispatch/principal binding.
 * Stop-only: no lease/funding/policy/pin check. Does not recall permits or authorize settlement. */
export async function createClosingSeal(tx:GrantSql,d:Record<string,unknown>,reason:ClosingReason,now=Date.now()){
 if(!["guardian_stop","authority_lost","reconcile_required"].includes(reason)||!Number.isSafeInteger(now)||now<0)throw Error("closing_request_invalid");
 const binding=Object.fromEntries(closingBindingFields.map(k=>{if(d[k]===undefined||d[k]===null)throw Error("closing_binding_invalid");return [k,d[k]];}));
 const bindingJson=closingCanonical(binding),runId=String(d.runId),old=await readClosingSeal(tx,runId);
 if(old){if(old.bindingJson!==bindingJson||old.reason!==reason)throw Error("closing_seal_conflict");return response(old);}
 const inventoryJson=closingCanonical(await inventory(tx,runId)),inventoryDigest=digest(inventoryJson),sealId=randomBytes(32).toString("hex");
 await tx.execute("INSERT INTO A1ClosingSeal VALUES(?,?,?,?,?,?,?,'a1-run-closing-seal-v1')",runId,sealId,bindingJson,reason,inventoryJson,inventoryDigest,now);
 await tx.execute("UPDATE AgentExecutionGrant SET cancelPending=1,state=CASE WHEN state='claimed' THEN 'unknown' ELSE state END WHERE runId=?",runId);
 return response({runId,sealId,sealedAtMs:now,inventoryDigest});
}
function response(s:{runId:string;sealId:string;sealedAtMs:number|bigint;inventoryDigest:string}){return {schema:1,action:"sealed",runId:s.runId,sealId:s.sealId,sealedAtMs:Number(s.sealedAtMs),inventoryDigest:s.inventoryDigest,authority:false,previousPermitsRecalled:false,externalModelHighWater:"unknown",cleanupAccepted:false,financialAccepted:false};}

