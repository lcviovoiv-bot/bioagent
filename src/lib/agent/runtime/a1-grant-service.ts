import { registerGuardianModel, MODEL_REGISTER_FIELDS, type ModelRegistrationCommand } from "./a1-model-register";
import { readGuardianModelBootstrap } from "./a1-model-bootstrap";
import { admitExecFrame, reportExecFrame, type ExecCommand } from "./a1-exec-admission";
import { parseAuthorityJson } from "./a1-strict-json";
import { admitDockerEffect, recordCreatedEffect, recordStartedEffect, type DockerCommand } from "./a1-effect-admission";
import { assertGuardianBootstrapSchema, bindGuardianBootstrap, guardianProjection } from "./a1-guardian-bootstrap";
import { createHash } from "node:crypto";
import { withPrismaGrantAuthority, assertRuntimeGrantFunded } from "./a1-grant-authority";
import { authenticateRuntimePrincipal, readActiveExecutionTicketKeys, runtimeServiceBearer } from "./a1-runtime-principal";
import { verifyExecutionTicket } from "./a1-execution-ticket";
import { assertExecutionOutcomeSchemaReady } from "./runtime-execution-outcome-store";
import { assertNoRuntimeCloseIntent } from "./runtime-billing-close-intent";
import type { Holder } from "./a1-execution-grant-store";

export const RUNTIME_HOLDER_LEASE_MS = 30_000;
type Operation = "model-register" | "model-bootstrap" | "claim" | "renew" | "status" | "bootstrap" | "effect-admit" | "fence-report" | "exec-admit" | "exec-report";
type Body = Holder & Partial<ModelRegistrationCommand> & { requestDigest:string; ticket?:string; guardianGeneration?:string; storageGeneration?:string; operationId?:string; phase?:DockerCommand["phase"]|"docker_exec"; payloadDigest?:string; containerId?:string|null; daemonId?:string; observation?:string;slot?:string;sequence?:number;language?:ExecCommand["language"];sourceSha256?:string;maxRuntimeMs?:number;responseDigest?:string|null };
const SHA=/^[a-f0-9]{64}$/;
const ID=/^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,255}$/;
const MAX_BODY=12_288;
class InvalidRequest extends Error {}
function deny():never{throw Error("runtime_grant_denied");}
async function readBody(request:Request,operation:Operation):Promise<Body>{
 const contentType=request.headers.get("content-type");
 if(!contentType||!/^application\/json(?:;\s*charset=utf-8)?$/i.test(contentType))throw new InvalidRequest();
 const length=request.headers.get("content-length");
 if(length!==null&&(!/^(0|[1-9][0-9]*)$/.test(length)||Number(length)>MAX_BODY))throw new InvalidRequest();
 if(request.headers.has("content-encoding"))throw new InvalidRequest();
 const reader=request.body?.getReader();if(!reader)throw new InvalidRequest();
 const chunks:Uint8Array[]=[];let size=0;
 try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>MAX_BODY){await reader.cancel();throw new InvalidRequest();}chunks.push(part.value);}}finally{reader.releaseLock();}
 let value:unknown;try{value=parseAuthorityJson(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)));}catch{throw new InvalidRequest();}
 if(!value||typeof value!=="object"||Array.isArray(value))throw new InvalidRequest();
 const v=value as Record<string,unknown>, fields=["executionId","instance","startNonce","epoch","requestDigest",...((operation==="claim"||operation==="bootstrap")?["ticket"]:[]),...(["bootstrap","model-bootstrap","model-register","effect-admit","fence-report","exec-admit","exec-report"].includes(operation)?["guardianGeneration","storageGeneration"]:[]),...(["effect-admit","fence-report","exec-admit","exec-report"].includes(operation)?["operationId","phase","payloadDigest","containerId","daemonId"]:[]),...(["fence-report","exec-report"].includes(operation)?["observation"]:[]),...(["exec-admit","exec-report"].includes(operation)?["slot","sequence","language","sourceSha256","maxRuntimeMs"]:[]),...(operation==="exec-report"?["responseDigest"]:[]),...(operation==="model-register"?MODEL_REGISTER_FIELDS:[])];
 if(Object.keys(v).length!==fields.length||Object.keys(v).some(k=>!fields.includes(k)))throw new InvalidRequest();
 for(const k of ["executionId","instance","startNonce"])if(typeof v[k]!=="string"||!ID.test(v[k] as string))throw new InvalidRequest();
 if(!Number.isSafeInteger(v.epoch)||Number(v.epoch)<1||Object.is(v.epoch,-0)||typeof v.requestDigest!=="string"||!SHA.test(v.requestDigest)
  ||((operation==="claim"||operation==="bootstrap")&&(typeof v.ticket!=="string"||v.ticket.length<1||v.ticket.length>8192)))throw new InvalidRequest();
 if(["bootstrap","model-bootstrap","model-register","effect-admit","fence-report","exec-admit","exec-report"].includes(operation)&&[v.guardianGeneration,v.storageGeneration].some(x=>typeof x!=="string"||!SHA.test(x)))throw new InvalidRequest();
 if(["effect-admit","fence-report"].includes(operation)){
  if(typeof v.operationId!=="string"||!SHA.test(v.operationId)||typeof v.payloadDigest!=="string"||!SHA.test(v.payloadDigest)||typeof v.daemonId!=="string"||!ID.test(v.daemonId)||!["docker_create","docker_start"].includes(String(v.phase)))throw new InvalidRequest();
  if(operation==="fence-report"?(!((v.phase==="docker_create"&&v.observation==="created")||(v.phase==="docker_start"&&v.observation==="started"))||typeof v.containerId!=="string"||!SHA.test(v.containerId)):(v.phase==="docker_create"?v.containerId!==null:typeof v.containerId!=="string"||!SHA.test(v.containerId)))throw new InvalidRequest();
 }
 if(operation==="exec-admit"||operation==="exec-report"){
  if(v.phase!=="docker_exec"||!Number.isSafeInteger(v.sequence)||Number(v.sequence)<1||Number(v.sequence)>100||v.slot!==`tool:${v.sequence}`
   ||![v.operationId,v.payloadDigest,v.sourceSha256,v.containerId].every(x=>typeof x==="string"&&SHA.test(x))
   ||typeof v.daemonId!=="string"||!ID.test(v.daemonId)||!["python","bash","r"].includes(String(v.language))
   ||!Number.isSafeInteger(v.maxRuntimeMs)||Number(v.maxRuntimeMs)<1||Number(v.maxRuntimeMs)>604800000)throw new InvalidRequest();
  if(operation==="exec-report"&&(!(v.observation==="finished"||v.observation==="unknown")||(v.observation==="finished"?typeof v.responseDigest!=="string"||!SHA.test(v.responseDigest):v.responseDigest!==null)))throw new InvalidRequest();
 }
 if(operation==="model-register" && MODEL_REGISTER_FIELDS.some(k=>typeof v[k]!=="string" || !SHA.test(v[k] as string)))throw new InvalidRequest();
 return v as Body;
}
function json(body:unknown,status=200){return Response.json(body,{status,headers:{"cache-control":"no-store"}});}
/** Routes expose only this operation envelope. Identity/owner/revision are derived from DB authority. */
export async function handleRuntimeGrantRequest(request:Request,dispatchId:string,operation:Operation):Promise<Response>{
 try{
  if(request.method!=="POST"||!SHA.test(dispatchId))throw new InvalidRequest();
  const bearer=runtimeServiceBearer(request),body=await readBody(request,operation);
  const result=await withPrismaGrantAuthority(async(tx,store)=>{
   // FIRST SQL statement is a write. Do not resolve principal or binding before this lock.
   const touched=await tx.execute("UPDATE AgentRun SET id=id WHERE id IN (SELECT runId FROM AgentExecutionGrant WHERE dispatchId=?)",dispatchId);
   if(touched!==1)deny();
   const principal=await authenticateRuntimePrincipal(tx,bearer);
   await assertExecutionOutcomeSchemaReady(tx);
   const rows=await tx.query<Record<string,unknown>>(`SELECT d.*,g.nodeLeaseHash,g.dispatchId AS currentDispatchId,
     g.approvedContentDigest AS currentContentDigest,g.userId AS grantUserId,g.projectId AS grantProjectId,
     r.userId AS runUserId,r.projectId AS runProjectId,r.workerLeaseToken,r.billingJobId,
     p.runId AS revisionRunId,p.revision AS currentRevision
     FROM RuntimeExecutionOutcomeDispatchBinding d JOIN AgentExecutionGrant g ON g.runId=d.runId AND g.revisionId=d.revisionId
     JOIN AgentRun r ON r.id=g.runId JOIN AgentPlanRevision p ON p.id=g.revisionId WHERE d.dispatchId=?`,dispatchId);
   if(rows.length!==1)deny();const d=rows[0];
   if(d.currentDispatchId!==dispatchId||d.currentContentDigest!==d.approvedContentDigest||d.grantUserId!==d.userId||d.grantProjectId!==d.projectId
    ||d.runUserId!==d.userId||d.runProjectId!==d.projectId||d.revisionRunId!==d.runId||Number(d.currentRevision)!==Number(d.revision)
    ||!Number.isSafeInteger(Number(d.revision))||Number(d.revision)<1||!Number.isSafeInteger(Number(d.epoch))||Number(d.epoch)<1)deny();
   for(const field of ["instance","deploymentId","signerId","kid"] as const)if(d[field]!==principal[field])deny();
   if(d.keyFingerprint!==principal.outcomeKeyFingerprint)deny();
   for(const field of ["executionId","instance","startNonce","requestDigest"] as const)if(d[field]!==body[field])deny();
   if(Number(d.epoch)!==body.epoch||typeof d.workerLeaseToken!=="string"||!d.workerLeaseToken
    ||createHash("sha256").update(d.workerLeaseToken).digest("hex")!==d.nodeLeaseHash)deny();
   const binding={runId:String(d.runId),revisionId:String(d.revisionId),userId:String(d.userId),projectId:String(d.projectId)};
   const holder={executionId:String(d.executionId),instance:String(d.instance),startNonce:String(d.startNonce),epoch:Number(d.epoch)};
   const bills=await tx.query<{jobId:string;billId:string}>(`SELECT j.id AS jobId,b.id AS billId FROM Job j JOIN TaskBill b ON b.jobId=j.id
    WHERE j.id=? AND j.userId=? AND j.projectId=? AND b.userId=j.userId AND b.status='running' AND j.adapter='agent-runtime' AND j.externalId=?`,
    typeof d.billingJobId==="string"?d.billingJobId:null,binding.userId,binding.projectId,`agent-runtime:${binding.runId}`);
   if(bills.length!==1)deny();await assertNoRuntimeCloseIntent(tx,{runId:binding.runId,...bills[0]});
   await assertRuntimeGrantFunded(tx,binding.runId);
   if(operation==="claim"||operation==="bootstrap"){
    const now=Date.now(),keys=await readActiveExecutionTicketKeys(tx,now);
    // Each configured key pins its own issuer/audience. No token field establishes authority.
    let accepted=false;
    for(const key of keys){try{
     const ticket=verifyExecutionTicket(body.ticket!,new Map([[key.kid,key.publicKeyPem]]),{...binding,action:"execute",issuer:key.issuer,audience:key.audience,dispatchId,approvedContentDigest:String(d.approvedContentDigest)},now);
     if(ticket.issuedAt<key.notBeforeMs||ticket.expiresAt>key.notAfterMs)deny();accepted=true;break;
    }catch{/* Try only other explicitly configured active public keys. */}}
    if(!accepted)deny();
    if(operation==="bootstrap")await assertGuardianBootstrapSchema(tx);
    const claimed=await store.claim(binding,holder,dispatchId,String(d.approvedContentDigest),RUNTIME_HOLDER_LEASE_MS);
    if(operation==="bootstrap"&&claimed.grant.state!=="claimed"){
     const status=await store.holderStatus(binding,holder,dispatchId);
     return {action:"stop_required",...status};
    }
    if(operation==="bootstrap"){
     const generation={guardianGeneration:body.guardianGeneration!,storageGeneration:body.storageGeneration!};
     await bindGuardianBootstrap(tx,dispatchId,holder,generation,body.requestDigest,claimed.action==="start",now);
     if(claimed.action==="start"){
      if(claimed.grant.leaseUntil===null)deny();
      const projection=await guardianProjection(tx,{dispatchId,holder,generation,manifestJson:claimed.grant.manifestJson,approvedContentDigest:String(d.approvedContentDigest),requestDigest:body.requestDigest,leaseUntil:claimed.grant.leaseUntil,now,principal});
      return {action:"start",state:claimed.grant.state,leaseUntil:claimed.grant.leaseUntil,projection};
     }
    }
    if(claimed.action==="start")return {action:"start",state:claimed.grant.state,leaseUntil:claimed.grant.leaseUntil};
    const status=await store.holderStatus(binding,holder,dispatchId);
    return {action:"reconcile",...status};
   }
   if(operation==="model-register"){
    const current=await store.holderStatus(binding,holder,dispatchId);
    if(!current.authority||current.leaseUntil===null)return {denied:true as const};
    const command=Object.fromEntries(MODEL_REGISTER_FIELDS.map(k=>[k,body[k]!])) as ModelRegistrationCommand;
    return registerGuardianModel(tx,{...holder,dispatchId,requestDigest:body.requestDigest,guardianGeneration:body.guardianGeneration!,storageGeneration:body.storageGeneration!,leaseUntil:current.leaseUntil,now:Date.now()},principal.deploymentId,command);
   }
   if(operation==="model-bootstrap"){
    const current=await store.holderStatus(binding,holder,dispatchId);
    if(!current.authority||current.leaseUntil===null)return {denied:true as const};
    return readGuardianModelBootstrap(tx,{...holder,dispatchId,requestDigest:body.requestDigest,guardianGeneration:body.guardianGeneration!,storageGeneration:body.storageGeneration!,leaseUntil:current.leaseUntil,now:Date.now()},principal.deploymentId);
   }
   if(operation==="exec-admit"||operation==="exec-report"){
    const current=await store.holderStatus(binding,holder,dispatchId);if(!current.authority||current.leaseUntil===null)return {denied:true as const};
    const ctx={...holder,dispatchId,requestDigest:body.requestDigest,guardianGeneration:body.guardianGeneration!,storageGeneration:body.storageGeneration!,leaseUntil:current.leaseUntil,now:Date.now()};
    const command:ExecCommand={operationId:body.operationId!,phase:"docker_exec",slot:body.slot!,sequence:body.sequence!,payloadDigest:body.payloadDigest!,sourceSha256:body.sourceSha256!,language:body.language!,maxRuntimeMs:body.maxRuntimeMs!,containerId:body.containerId!,daemonId:body.daemonId!};
    return operation==="exec-admit"?admitExecFrame(tx,ctx,command):reportExecFrame(tx,ctx,command,body.observation as "finished"|"unknown",body.responseDigest!);
   }
   if(operation==="effect-admit"||operation==="fence-report"){
    if(body.phase!=="docker_create"&&body.phase!=="docker_start")deny();
    const current=await store.holderStatus(binding,holder,dispatchId);if(!current.authority||current.leaseUntil===null)return {denied:true as const};
    const ctx={...holder,dispatchId,requestDigest:body.requestDigest,guardianGeneration:body.guardianGeneration!,storageGeneration:body.storageGeneration!,leaseUntil:current.leaseUntil,now:Date.now()};
    const command={operationId:body.operationId!,phase:body.phase!,payloadDigest:body.payloadDigest!,containerId:body.containerId!,daemonId:body.daemonId!};
    return operation==="effect-admit"?admitDockerEffect(tx,ctx,command):body.observation==="started"?recordStartedEffect(tx,ctx,command):recordCreatedEffect(tx,ctx,command);
   }
   if(operation==="renew"){
    const renewed=await store.renew(binding,holder,dispatchId,RUNTIME_HOLDER_LEASE_MS);
    const now=Date.now();return {action:renewed.action,state:renewed.grant.state,leaseUntil:renewed.grant.leaseUntil,serverNowMs:now,leaseDurationMs:renewed.grant.leaseUntil===null?0:Math.max(0,renewed.grant.leaseUntil-now)};
   }
   const status=await store.holderStatus(binding,holder,dispatchId);
   return {action:status.authority?"continue":"stop_required",...status};
  });
  if("denied" in result)return json({error:"runtime_grant_denied"},409);
  return json(result);
 }catch(error){
  if(error instanceof InvalidRequest)return json({error:"invalid_runtime_grant_request"},400);
  if(error instanceof Error&&error.message==="runtime_principal_denied")return json({error:"runtime_authentication_required"},401);
  if(error instanceof Error&&(error.message.endsWith("schema_not_ready")||error.message==="runtime_ticket_registry_invalid"))return json({error:"runtime_grant_unavailable"},503);
  // Never echo database errors, token claims, bearer tokens, owner identity or key material.
  return json({error:"runtime_grant_denied"},409);
 }
}
