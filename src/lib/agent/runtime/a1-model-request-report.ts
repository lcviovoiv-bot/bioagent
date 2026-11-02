import { createHash } from "node:crypto";
import type { GrantDatabase } from "./a1-execution-grant-store";
import { readRuntimeOutcomeRegistry } from "./a1-runtime-outcome-registry";
import { authenticatedModelEvidence, verifyModelEvidence } from "./a1-model-evidence";
import { authenticateRuntimePrincipal } from "./a1-runtime-principal";
import { assertExecutionOutcomeSchemaReady } from "./runtime-execution-outcome-store";
import { assertModelRequestSchema } from "./a1-model-request-schema";
import { expectedModelRegistration, readBoundModelRegistration } from "./a1-model-registration-store";

export type ModelReportCommand = { executionId:string; instance:string; startNonce:string; epoch:number; requestDigest:string; guardianGeneration:string; storageGeneration:string; identityDigest:string; sequence:number; requestId:string; operationId:string; variant:"settled"|"reserved_unknown"|"commit_unknown"|"proven_absent"; proof:string };
const canon=(v:any):string => v===null || typeof v!=="object" ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(canon).join(",")}]` : `{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`;
const digest=(v:unknown)=>createHash("sha256").update(canon(v),"utf8").digest("hex");
const deny=():never=>{throw Error("model_report_denied");};
const num=(x:unknown)=>{if(typeof x!=="number"&&typeof x!=="bigint")return deny();const n=Number(x);if(!Number.isSafeInteger(n)||n<0)return deny();return n;};
const eq=(a:unknown,b:unknown)=>{if(a!==b)deny();};
/** Internal only. The transaction adapter must hold a SQLite write lock from the first statement. */
export async function reportModelRequest(db:GrantDatabase, dispatchId:string, bearer:string, body:ModelReportCommand, clock:()=>number=Date.now) {
 const fields=["executionId","instance","startNonce","epoch","requestDigest","guardianGeneration","storageGeneration","identityDigest","sequence","requestId","operationId","variant","proof"];
 if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==fields.length||Object.keys(body).some(k=>!fields.includes(k))||!Number.isSafeInteger(body.sequence)||body.sequence<1||!Number.isSafeInteger(body.epoch)||body.epoch<1||!["settled","reserved_unknown","commit_unknown","proven_absent"].includes(body.variant)||typeof body.proof!=="string"||Buffer.byteLength(body.proof)>16384)deny();
 return db.transaction(async tx=>{
  if(await tx.execute("UPDATE main.AgentRun SET id=id WHERE id IN (SELECT runId FROM main.RuntimeExecutionOutcomeDispatchBinding WHERE dispatchId=?)",dispatchId)!==1)deny();
  const nowMs=clock(); if(!Number.isSafeInteger(nowMs)||nowMs<0)deny();
  if((await tx.query("SELECT name FROM sqlite_temp_master")).length)deny();
  await assertExecutionOutcomeSchemaReady(tx); await assertModelRequestSchema(tx);
  const principal=await authenticateRuntimePrincipal(tx,bearer);
  const fixed=await tx.query<Record<string,any>>(`SELECT d.*,r.userId AS ownerUserId,r.projectId AS ownerProjectId,p.revision AS boundRevision FROM main.RuntimeExecutionOutcomeDispatchBinding d JOIN main.AgentRun r ON r.id=d.runId JOIN main.AgentPlanRevision p ON p.id=d.revisionId AND p.runId=d.runId WHERE d.dispatchId=?`,dispatchId);
  if(fixed.length!==1)deny(); const d=fixed[0];
  eq(d.userId,d.ownerUserId);eq(d.projectId,d.ownerProjectId);eq(num(d.revision),num(d.boundRevision));
  for(const k of ["instance","deploymentId","signerId","kid"] as const)eq(d[k],principal[k]);eq(d.keyFingerprint,principal.outcomeKeyFingerprint);
  for(const k of ["executionId","instance","startNonce","requestDigest"] as const)eq(d[k],body[k]);eq(num(d.epoch),body.epoch);
  const expected={deploymentId:d.deploymentId,signerId:d.signerId,kid:d.kid,keyFingerprint:d.keyFingerprint};
  const dispatch={deploymentId:d.deploymentId,signerId:d.signerId,kid:d.kid,outcomeKeyFingerprint:d.keyFingerprint};
  const keys=await readRuntimeOutcomeRegistry(tx,{purpose:"observe_dispatch",nowMs,principal,dispatch});
  const verify=(token:string)=>authenticatedModelEvidence(verifyModelEvidence(token,keys,expected,nowMs));
  const proof=verify(body.proof), e=proof.envelope, i=e.identity, b=i.binding;
  eq(e.kind,body.variant);eq(e.identityDigest,body.identityDigest);eq(i.sequence,body.sequence);eq(i.requestId,body.requestId);eq(i.operationId,body.operationId);
  for(const k of ["runId","revisionId","userId","projectId","dispatchId","executionId","instance","startNonce","requestDigest","approvedContentDigest"] as const)eq(b[k],d[k]);
  eq(b.revision,num(d.revision));eq(b.epoch,num(d.epoch));eq(b.guardianGeneration,body.guardianGeneration);eq(b.storageGeneration,body.storageGeneration);
  const rows=await tx.query<Record<string,any>>("SELECT * FROM main.A1ModelRequestAdmission WHERE dispatchId=? AND sequence=?",dispatchId,body.sequence);if(rows.length!==1)deny();const a=rows[0];
  eq(a.identityDigest,e.identityDigest);eq(a.requestId,i.requestId);eq(a.operationId,i.operationId);
  let stored:any;try{stored=JSON.parse(a.identityJson);}catch{return deny();}eq(canon(stored),canon(i));
  const allocation=verify(a.allocationProofToken);eq(allocation.proofId,a.allocationProofId);eq(allocation.envelope.kind,"allocation");eq(allocation.envelope.identityDigest,e.identityDigest);eq(canon(allocation.envelope.identity),canon(i));
  const firstRows=await tx.query<Record<string,any>>("SELECT * FROM main.A1ModelRequestAdmission WHERE dispatchId=? AND sequence=1",dispatchId);if(firstRows.length!==1)deny();const firstRow=firstRows[0];
  const first=verify(firstRow.allocationProofToken),fi=first.envelope.identity;eq(first.proofId,firstRow.allocationProofId);eq(first.envelope.kind,"allocation");eq(first.envelope.identityDigest,firstRow.identityDigest);eq(fi.sequence,1);eq(fi.requestId,firstRow.requestId);eq(fi.operationId,firstRow.operationId);eq(canon(fi),canon(JSON.parse(firstRow.identityJson)));eq(canon(fi.binding),canon(b));eq(first.envelope.journal.journalInstanceId,e.journal.journalInstanceId);eq(first.envelope.journal.journalInstanceId,allocation.envelope.journal.journalInstanceId);eq(first.envelope.journal.storageGeneration,allocation.envelope.journal.storageGeneration);
  const binding=Object.fromEntries(["runId","revisionId","revision","userId","projectId","dispatchId","executionId","instance","startNonce","epoch","guardianGeneration","storageGeneration","requestDigest","approvedContentDigest","modelPolicyHash"].map(k=>[k,b[k]])) as typeof b;
  const projection={binding,bindingDigest:i.bindingDigest,deploymentPin:i.deploymentPin}; eq(expectedModelRegistration(projection).registrationDigest,i.registrationDigest);
  if(!await readBoundModelRegistration(tx,projection))deny();
  const admission={schema:1,action:"admit",identityDigest:e.identityDigest,sequence:i.sequence,requestId:i.requestId,operationId:i.operationId,serverNowMs:num(a.admittedAtMs),deadlineMs:num(a.deadlineMs)};
  const f=e.facts;if(e.kind==="settled" && f.ledger.call.responseBytes>24000 && (!f.quarantine || f.delivery))deny();const ref=f.sending ?? f.allocationBarrier;if(ref)eq(ref.admissionDigest,digest(admission));
  const ledgerDigest=f.ledger===null?null:digest(f.ledger),response=f.ledger?.call?.responseSha256??null,delivery=f.delivery?proof.proofId:null;
  const existing=await tx.query<Record<string,any>>("SELECT * FROM main.A1ModelRequestObservation WHERE proofId=?",proof.proofId);
  if(existing.length>1)deny();
  if(existing.length){const x=existing[0];eq(x.proofToken,proof.token);eq(x.dispatchId,dispatchId);eq(num(x.sequence),body.sequence);eq(x.identityDigest,e.identityDigest);eq(x.variant,e.kind);eq(x.ledgerProjectionDigest,ledgerDigest);eq(x.responseSha256,response);eq(x.deliveryProofId,delivery);}
  const oldQ=await tx.query<Record<string,any>>("SELECT * FROM main.A1ModelRequestQuarantine WHERE dispatchId=?",dispatchId);if(oldQ.length>1)deny();
  if(f.quarantine){
   const q=f.quarantine, trigger=await tx.query<Record<string,any>>("SELECT * FROM main.A1ModelRequestAdmission WHERE dispatchId=? AND identityDigest=?",dispatchId,q.identityDigest);if(trigger.length!==1)deny();
   const original=verify(trigger[0].allocationProofToken);eq(original.proofId,trigger[0].allocationProofId);eq(original.envelope.kind,"allocation");eq(original.envelope.identityDigest,q.identityDigest);eq(original.envelope.identity.binding.dispatchId,dispatchId);eq(canon(original.envelope.identity.binding),canon(b));eq(original.envelope.journal.journalInstanceId,first.envelope.journal.journalInstanceId);eq(original.envelope.journal.storageGeneration,first.envelope.journal.storageGeneration);eq(original.envelope.identity.sequence,num(trigger[0].sequence));eq(original.envelope.identity.requestId,trigger[0].requestId);eq(original.envelope.identity.operationId,trigger[0].operationId);eq(canon(original.envelope.identity),canon(JSON.parse(trigger[0].identityJson)));
   if(oldQ.length){eq(oldQ[0].quarantineDigest,digest(q));eq(oldQ[0].reason,q.reason);}
  }
  if(!existing.length)await tx.execute("INSERT INTO main.A1ModelRequestObservation (proofId,proofToken,dispatchId,sequence,identityDigest,variant,ledgerProjectionDigest,responseSha256,deliveryProofId,observedAtMs) VALUES (?,?,?,?,?,?,?,?,?,?)",proof.proofId,proof.token,dispatchId,body.sequence,e.identityDigest,e.kind,ledgerDigest,response,delivery,nowMs);
  if(f.quarantine&&!oldQ.length)await tx.execute("INSERT INTO main.A1ModelRequestQuarantine (dispatchId,proofId,quarantineDigest,reason,quarantinedAtMs) VALUES (?,?,?,?,?)",dispatchId,proof.proofId,digest(f.quarantine),f.quarantine.reason,nowMs);
  const fresh=clock();if(!Number.isSafeInteger(fresh)||fresh<nowMs)deny();
  const freshKeys=await readRuntimeOutcomeRegistry(tx,{purpose:"observe_dispatch",nowMs:fresh,principal,dispatch});
  let trigger:Record<string,any>[]=[];
  if(f.quarantine){trigger=await tx.query<Record<string,any>>("SELECT allocationProofToken,allocationProofId FROM main.A1ModelRequestAdmission WHERE dispatchId=? AND identityDigest=?",dispatchId,f.quarantine.identityDigest);if(trigger.length!==1)deny();}
  const finalNow=clock();if(!Number.isSafeInteger(finalNow)||finalNow<fresh)deny();
  const again=(token:string)=>authenticatedModelEvidence(verifyModelEvidence(token,freshKeys,expected,finalNow));
  eq(again(proof.token).proofId,proof.proofId);eq(again(allocation.token).proofId,allocation.proofId);eq(again(first.token).proofId,first.proofId);
  if(f.quarantine)eq(again(trigger[0].allocationProofToken).proofId,trigger[0].allocationProofId);
  return {schema:1,action:existing.length?"reconcile":"observed",identityDigest:e.identityDigest,proofId:proof.proofId,variant:e.kind,dispatchQuarantined:!!(oldQ.length||f.quarantine)};
 });
}





