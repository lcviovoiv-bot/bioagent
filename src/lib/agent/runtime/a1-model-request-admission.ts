import { createHash } from "node:crypto";
import { readRuntimeOutcomeRegistry } from "./a1-runtime-outcome-registry";
import { authenticatedModelEvidence, verifyModelEvidence } from "./a1-model-evidence";
import { withPrismaGrantAuthority, assertRuntimeGrantFunded } from "./a1-grant-authority";
import { authenticateRuntimePrincipal } from "./a1-runtime-principal";
import { assertExecutionOutcomeSchemaReady } from "./runtime-execution-outcome-store";
import { assertModelRequestSchema } from "./a1-model-request-schema";
import { readGuardianModelBootstrap } from "./a1-model-bootstrap";
import { readBoundModelRegistration } from "./a1-model-registration-store";
import { readModelProducerPolicy } from "./a1-model-producer-policy";

const canon=(v:any):string=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?`[${v.map(canon).join(",")}]`:`{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`;
const digest=(v:unknown)=>createHash("sha256").update(canon(v),"utf8").digest("hex");

/** Signing authority is loaded inside the writer transaction. */
export async function admitModelRequest(args: {dispatchId:string; bearer:string; allocationProofToken:string}) {
 const {dispatchId,bearer,allocationProofToken}=args;
 if(!/^[a-f0-9]{64}$/.test(dispatchId)) throw Error("model_admission_denied");
 return withPrismaGrantAuthority(async (tx,store)=>{
  // This is deliberately the first SQL statement in the writer transaction.
  if(await tx.execute("UPDATE main.AgentRun SET id=id WHERE id IN (SELECT runId FROM main.RuntimeExecutionOutcomeDispatchBinding WHERE dispatchId=?)",dispatchId)!==1) throw Error("model_admission_denied");
  // Shared authority helpers use unqualified names: reject TEMP objects before invoking them.
  if((await tx.query("SELECT name FROM sqlite_temp_master LIMIT 1")).length)throw Error("model_admission_temp_schema_denied");
  const principal=await authenticateRuntimePrincipal(tx,bearer);
  await assertExecutionOutcomeSchemaReady(tx); await assertModelRequestSchema(tx);
  const rows=await tx.query<Record<string,unknown>>(`SELECT d.*,g.dispatchId AS currentDispatchId,g.approvedContentDigest AS currentDigest,g.userId AS grantUserId,g.projectId AS grantProjectId,g.nodeLeaseHash,r.workerLeaseToken,r.userId AS runUserId,r.projectId AS runProjectId,p.runId AS revisionRunId,p.revision AS currentRevision FROM main.RuntimeExecutionOutcomeDispatchBinding d JOIN main.AgentExecutionGrant g ON g.runId=d.runId AND g.revisionId=d.revisionId JOIN main.AgentRun r ON r.id=g.runId JOIN main.AgentPlanRevision p ON p.id=g.revisionId WHERE d.dispatchId=?`,dispatchId);
  if(rows.length!==1)throw Error("model_admission_denied"); const d=rows[0];
  if(d.currentDispatchId!==dispatchId||d.currentDigest!==d.approvedContentDigest||d.grantUserId!==d.userId||d.grantProjectId!==d.projectId||d.runUserId!==d.userId||d.runProjectId!==d.projectId||d.revisionRunId!==d.runId||Number(d.currentRevision)!==Number(d.revision)||!Number.isSafeInteger(Number(d.revision))||Number(d.revision)<1||!Number.isSafeInteger(Number(d.epoch))||Number(d.epoch)<1||typeof d.workerLeaseToken!=="string"||!d.workerLeaseToken||createHash("sha256").update(d.workerLeaseToken).digest("hex")!==d.nodeLeaseHash)throw Error("model_admission_denied");
  for(const field of ["instance","deploymentId","signerId","kid"] as const) if(d[field]!==principal[field])throw Error("model_admission_denied");
  if(d.keyFingerprint!==principal.outcomeKeyFingerprint)throw Error("model_admission_denied");
  const binding={runId:String(d.runId),revisionId:String(d.revisionId),userId:String(d.userId),projectId:String(d.projectId)};
  const holder={executionId:String(d.executionId),instance:String(d.instance),startNonce:String(d.startNonce),epoch:Number(d.epoch)};
  await assertRuntimeGrantFunded(tx,binding.runId);
  const live=await store.holderStatus(binding,holder,dispatchId);
  if(!live.authority||live.state!=="claimed"||live.leaseUntil===null)throw Error("model_admission_denied");
  const now=Date.now(); if(!Number.isSafeInteger(now)||now<0)throw Error("model_admission_clock_invalid");
  const expected={deploymentId:String(d.deploymentId),signerId:String(d.signerId),kid:String(d.kid),keyFingerprint:String(d.keyFingerprint)};
  const keys=await readRuntimeOutcomeRegistry(tx,{purpose:"model_admission",nowMs:now,principal});
  const proof=authenticatedModelEvidence(verifyModelEvidence(allocationProofToken,keys,expected,now));
  const e=proof.envelope, i=e.identity, b=i.binding;
  if(e.kind!=="allocation"||(i.sequence===1&&(e.facts.allocation.previousCompletedProofId!==null||e.facts.precedingSettledProjectionDigest!==null||e.facts.precedingDeliveryProofId!==null)))throw Error("model_admission_sequence_unsupported");
  for(const field of ["runId","revisionId","userId","projectId","dispatchId","executionId","instance","startNonce","requestDigest","approvedContentDigest"] as const) if(b[field]!==d[field])throw Error("model_admission_binding_invalid");
  if(b.revision!==Number(d.revision)||b.epoch!==Number(d.epoch))throw Error("model_admission_binding_invalid");
  if(e.journal.storageGeneration!==b.storageGeneration||e.facts.allocation.fact.storageGeneration!==b.storageGeneration||e.facts.allocation.fact.journalInstanceId!==e.journal.journalInstanceId)throw Error("model_admission_binding_invalid");
  const context={...holder,dispatchId,requestDigest:String(d.requestDigest),guardianGeneration:b.guardianGeneration,storageGeneration:b.storageGeneration,leaseUntil:live.leaseUntil,now};
  const projection=await readGuardianModelBootstrap(tx,context,principal.deploymentId);
  const policy=JSON.parse(projection.policyJson).policy;
  if(!policy||i.model!==policy.model||i.promptCeiling.validatorId!==policy.promptValidatorId||i.promptCeiling.tokens>policy.maxPromptTokens||i.completionLimit>policy.maxCompletionTokens||!Number.isSafeInteger(policy.maxRequests)||i.sequence>policy.maxRequests)throw Error("model_admission_policy_invalid");
  if(JSON.stringify(Object.keys(projection.binding).sort().map(k=>[k,projection.binding[k as keyof typeof projection.binding]]))!==JSON.stringify(Object.keys(b).sort().map(k=>[k,b[k]]))||projection.bindingDigest!==i.bindingDigest||JSON.stringify(projection.deploymentPin)!==JSON.stringify(Object.fromEntries(Object.keys(projection.deploymentPin).map(k=>[k,i.deploymentPin[k]]))))throw Error("model_admission_binding_invalid");
  const registration=await readBoundModelRegistration(tx,projection);
  if(!registration||typeof registration.registrationDigest!=="string"||!/^[a-f0-9]{64}$/.test(registration.registrationDigest)||registration.registrationDigest!==i.registrationDigest)throw Error("model_admission_registration_missing");
  const models=await tx.query<{configVersion:number|bigint;configHash:string;policyHash:string}>("SELECT configVersion,configHash,policyHash FROM main.AgentModelApproval WHERE runId=?",binding.runId);
  if(models.length!==1||i.policyPin.namespace!=="model-routing"||i.policyPin.key!=="a1-platform-model-policy"||i.policyPin.configVersion!==Number(models[0].configVersion)||i.policyPin.configHash!==models[0].configHash||i.policyPin.modelPolicyHash!==models[0].policyHash)throw Error("model_admission_policy_invalid");
  if((await tx.query("SELECT dispatchId FROM main.A1ModelRequestQuarantine WHERE dispatchId=?",dispatchId)).length)throw Error("model_admission_quarantined");
  // This declaration is not custody attestation; production policy must stay empty
  // until independent key-to-release custody has been accepted.
  let predecessorToken:string|undefined, firstToken:string|undefined, previousAllocationToken:string|undefined;
  let producerPin:Parameters<typeof readModelProducerPolicy>[1]|undefined;
  if(i.sequence>1){
   const rows=await tx.query<Record<string,any>>("SELECT * FROM main.A1ModelRequestAdmission WHERE dispatchId=? ORDER BY sequence",dispatchId);
   if(rows.length<i.sequence-1||rows.length>i.sequence||rows.some((r,n)=>Number(r.sequence)!==n+1))throw Error("model_admission_sequence_unsupported");
   const firstRow=rows[0], previous=rows[i.sequence-2];
   const first=authenticatedModelEvidence(verifyModelEvidence(firstRow.allocationProofToken,keys,expected,now));
   const previousAllocation=authenticatedModelEvidence(verifyModelEvidence(previous.allocationProofToken,keys,expected,now));
   const fi=first.envelope.identity;
   if(first.proofId!==firstRow.allocationProofId||first.envelope.kind!=="allocation"||fi.sequence!==1||first.envelope.identityDigest!==firstRow.identityDigest||canon(fi)!==canon(JSON.parse(firstRow.identityJson))||canon(fi.binding)!==canon(b)||first.envelope.journal.journalInstanceId!==e.journal.journalInstanceId||first.envelope.journal.storageGeneration!==e.journal.storageGeneration||previousAllocation.proofId!==previous.allocationProofId||previousAllocation.envelope.kind!=="allocation"||previousAllocation.envelope.identityDigest!==previous.identityDigest||canon(previousAllocation.envelope.identity)!==canon(JSON.parse(previous.identityJson))||previousAllocation.envelope.journal.journalInstanceId!==first.envelope.journal.journalInstanceId)throw Error("model_admission_sequence_unsupported");
   const id=e.facts.allocation.previousCompletedProofId;
   if(!id||id!==e.facts.precedingDeliveryProofId)throw Error("model_admission_sequence_unsupported");
   const observations=await tx.query<Record<string,any>>("SELECT * FROM main.A1ModelRequestObservation WHERE proofId=? AND dispatchId=? AND sequence=?",id,dispatchId,i.sequence-1);
   if(observations.length!==1)throw Error("model_admission_sequence_unsupported");
   const o=observations[0], settled=authenticatedModelEvidence(verifyModelEvidence(o.proofToken,keys,expected,now)), se=settled.envelope, si=se.identity, sf=se.facts;
   if(settled.proofId!==id||o.variant!=="settled"||o.deliveryProofId!==id||se.kind!=="settled"||si.sequence!==i.sequence-1||se.identityDigest!==previous.identityDigest||o.identityDigest!==previous.identityDigest||canon(si)!==canon(JSON.parse(previous.identityJson))||canon(si.binding)!==canon(b)||si.registrationDigest!==i.registrationDigest||canon(si.deploymentPin)!==canon(i.deploymentPin)||canon(si.policyPin)!==canon(i.policyPin)||se.journal.journalInstanceId!==first.envelope.journal.journalInstanceId||se.journal.storageGeneration!==first.envelope.journal.storageGeneration||!sf.sending||sf.sending.state!=="sending_consumed"||!sf.delivery||sf.delivery.state!=="received_no_replay"||!sf.delivery.offerFact||!sf.delivery.receiptFact||sf.quarantine!==null||digest(sf.ledger)!==o.ledgerProjectionDigest||o.ledgerProjectionDigest!==e.facts.precedingSettledProjectionDigest||o.responseSha256!==sf.ledger.call.responseSha256)throw Error("model_admission_sequence_unsupported");
   if(!(previousAllocation.envelope.facts.allocation.fact.eventSequence<sf.sending.fact.eventSequence&&sf.sending.fact.eventSequence<sf.delivery.offerFact.eventSequence&&sf.delivery.offerFact.eventSequence<sf.delivery.receiptFact.eventSequence&&sf.delivery.receiptFact.eventSequence<=se.journal.eventSequence&&se.journal.eventSequence<e.facts.allocation.fact.eventSequence)||new Set([sf.sending.fact.eventDigest,sf.delivery.offerFact.eventDigest,sf.delivery.receiptFact.eventDigest]).size!==3)throw Error("model_admission_sequence_unsupported");
   const declared=await tx.query<{releaseManifestHash:unknown}>("SELECT releaseManifestHash FROM main.A1ModelEvidenceProducerPolicy WHERE dispatchId=?",dispatchId);
   if(declared.length!==1||typeof declared[0].releaseManifestHash!=="string"||!/^[a-f0-9]{64}$/.test(declared[0].releaseManifestHash))throw Error("model_producer_policy_denied");
   const pin:Parameters<typeof readModelProducerPolicy>[1]={dispatchId,principalId:principal.id,runId:binding.runId,revisionId:binding.revisionId,userId:binding.userId,projectId:binding.projectId,guardianGeneration:b.guardianGeneration,journalInstanceId:first.envelope.journal.journalInstanceId,storageGeneration:first.envelope.journal.storageGeneration,ledgerSchemaId:projection.deploymentPin.ledgerSchemaId,ledgerInstanceId:projection.deploymentPin.ledgerInstanceId,kid:principal.kid,deploymentId:principal.deploymentId,signerId:principal.signerId,bindingDigest:projection.bindingDigest,registrationDigest:registration.registrationDigest,spkiSha256:principal.outcomeKeyFingerprint,releaseManifestHash:declared[0].releaseManifestHash,nowMs:now};
   await readModelProducerPolicy(tx,pin);producerPin=pin;predecessorToken=settled.token;firstToken=first.token;previousAllocationToken=previousAllocation.token;
  }
  const recheckSequence=async (at:number)=>{if(producerPin){await readModelProducerPolicy(tx,{...producerPin,nowMs:at});const sampled=Date.now();if(!Number.isSafeInteger(sampled)||sampled<at)throw Error("model_admission_clock_invalid");const k=await readRuntimeOutcomeRegistry(tx,{purpose:"model_admission",nowMs:sampled,principal});const final=Date.now();if(!Number.isSafeInteger(final)||final<sampled)throw Error("model_admission_clock_invalid");verifyModelEvidence(allocationProofToken,k,expected,final);verifyModelEvidence(predecessorToken!,k,expected,final);verifyModelEvidence(firstToken!,k,expected,final);verifyModelEvidence(previousAllocationToken!,k,expected,final);return final;}return at;};
  const prior=await tx.query<Record<string,unknown>>("SELECT * FROM main.A1ModelRequestAdmission WHERE dispatchId=? AND sequence=?",dispatchId,i.sequence);
  if(prior.length){const row=prior[0];if(prior.length!==1||Number(row.sequence)!==i.sequence||row.identityDigest!==e.identityDigest||row.allocationProofId!==proof.proofId||row.allocationProofToken!==proof.token||row.identityJson!==JSON.stringify(i))throw Error("model_admission_conflict");const serverNowMs=Date.now();if(!Number.isSafeInteger(serverNowMs)||serverNowMs<projection.serverNowMs)throw Error("model_admission_clock_invalid");const fresh=await readRuntimeOutcomeRegistry(tx,{purpose:"model_admission",nowMs:serverNowMs,principal});const finalNow=Date.now();if(!Number.isSafeInteger(finalNow)||finalNow<serverNowMs)throw Error("model_admission_clock_invalid");verifyModelEvidence(allocationProofToken,fresh,expected,finalNow);await recheckSequence(finalNow);return {schema:1,action:"reconcile" as const,sequence:i.sequence,identityDigest:e.identityDigest,requestId:i.requestId,operationId:i.operationId,serverNowMs,deadlineMs:Number(row.deadlineMs)};}
  const admittedAtMs=Date.now(),deadlineMs=Math.min(live.leaseUntil,projection.leaseUntil,admittedAtMs+2000);
  if(!Number.isSafeInteger(admittedAtMs)||admittedAtMs<projection.serverNowMs||!Number.isSafeInteger(deadlineMs)||deadlineMs<=admittedAtMs)throw Error("model_admission_clock_invalid");
  await tx.execute("INSERT INTO main.A1ModelRequestAdmission (dispatchId,sequence,requestId,operationId,identityDigest,identityJson,allocationProofId,allocationProofToken,admittedAtMs,deadlineMs) VALUES(?,?,?,?,?,?,?,?,?,?)",dispatchId,i.sequence,i.requestId,i.operationId,e.identityDigest,JSON.stringify(i),proof.proofId,proof.token,admittedAtMs,deadlineMs);
  const end=Date.now(); if(!Number.isSafeInteger(end)||end<admittedAtMs||end>=deadlineMs)throw Error("model_admission_expired");
  // Revalidate the signature/key window after the write; any failure rolls back.
  const fresh=await readRuntimeOutcomeRegistry(tx,{purpose:"model_admission",nowMs:end,principal});
  const finalNow=Date.now(); if(!Number.isSafeInteger(finalNow)||finalNow<end||finalNow>=deadlineMs)throw Error("model_admission_expired");
  verifyModelEvidence(allocationProofToken,fresh,expected,finalNow);
  const completed=await recheckSequence(finalNow);if(completed>=deadlineMs)throw Error("model_admission_expired");
  return {schema:1,action:"admit" as const,sequence:i.sequence,identityDigest:e.identityDigest,requestId:i.requestId,operationId:i.operationId,serverNowMs:admittedAtMs,deadlineMs};
 });
}
