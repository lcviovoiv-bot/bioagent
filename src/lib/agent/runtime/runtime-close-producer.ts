import type {GrantDatabase,GrantSql} from "./a1-execution-grant-store";
import {runtimeRevisionSetDigest,prepareRuntimeClose,type CloseIntent} from "./runtime-billing-close-intent";
import {assertFinancialCloseSchema,closeInventory,enqueueCloseObligations,stableCloseJson,type ModelCloseInventoryAdapter,unavailableModelCloseInventory} from "./runtime-close-obligations";
import {readRuntimeChargePolicy,actualCustomerCharge} from "./runtime-charge-policy";
import {CLOSE_FACTS,authenticatedCloseWitness,reauthorizeCloseWitness,closeHash,type VerifiedCloseWitness,type CloseFact,type CloseWitnessRegistry,type CloseWitnessBacking,verifyCloseWitness} from "./runtime-close-witness";
import {verifyExecutionOutcomeReceipt,authenticatedExecutionOutcome,type ExecutionOutcomeKeyRegistry} from "./a1-execution-outcome-receipt";
import {hasPrestartFence} from "./runtime-prestart-failure-close";

type Binding={runId:string;jobId:string;billId:string;userId:string;projectId:string;status:string;frozenFen:number;freezeLedgerId:string;fundingEpochId:string;fundingDecisionDigest:string};
type Seal={version:1;binding:Binding;inventoryJson:string;revisionSetDigest:string;policyDigest:string;terminalStatus:"completed"|"failed"|"cancelled";sealedAtMs:number};
/** Installed by server composition, never constructed from request input or a
 * token's earlier verification snapshot. Read the live configuration source
 * each invocation, including after replacing the entire registry object. Reads
 * must use local server configuration / this SQL transaction, never remote I/O. */
export interface FinancialCloseAuthorityReader {
  readCurrent(tx:GrantSql):Promise<Readonly<{closeWitnessKeys:CloseWitnessRegistry;outcomeKeys:ExecutionOutcomeKeyRegistry}>>;
}
export const unavailableFinancialCloseAuthorities:FinancialCloseAuthorityReader={async readCurrent(){throw Error("financial_close_current_authority_unavailable");}};
async function currentAuthorities(tx:GrantSql,reader:FinancialCloseAuthorityReader){
  if(!reader || typeof reader.readCurrent!=="function")throw Error("financial_close_current_authority_unavailable");
  const current=await reader.readCurrent(tx);
  if(!current || typeof current.closeWitnessKeys?.get!=="function" || typeof current.outcomeKeys?.get!=="function")throw Error("financial_close_current_authority_unavailable");
  return current;
}
async function binding(tx:GrantSql,runId:string):Promise<Binding> {
  const rows=await tx.query<Binding>(`SELECT r.id AS runId,j.id AS jobId,b.id AS billId,r.userId,r.projectId,r.status,b.frozenFen,l.id AS freezeLedgerId,o.epochId AS fundingEpochId,d.payloadDigest AS fundingDecisionDigest
    FROM AgentRun r JOIN Job j ON j.id=r.billingJobId JOIN TaskBill b ON b.jobId=j.id
    JOIN RuntimeFundingOrigin o ON o.runId=r.id JOIN RuntimeFundingDecision d ON d.runId=r.id
    JOIN WalletLedger l ON l.id=d.freezeLedgerId
    WHERE r.id=? AND j.userId=r.userId AND j.projectId=r.projectId AND j.planId IS r.planId
    AND j.adapter='agent-runtime' AND j.externalId=('agent-runtime:'||r.id)
    AND b.userId=r.userId AND b.billingAuthority='local' AND b.controlBillId=''
    AND o.jobId=j.id AND o.userId=r.userId AND o.projectId=r.projectId AND o.authority='local'
    AND d.jobId=j.id AND d.userId=r.userId AND d.projectId=r.projectId AND d.epochId=o.epochId AND d.kind='local_freeze'
    AND d.billId=b.id AND d.amountFen=b.frozenFen AND l.billId=b.id AND l.userId=r.userId AND l.kind='freeze' AND l.amountFen=b.frozenFen`,runId);
  if(rows.length!==1 || !Number.isSafeInteger(Number(rows[0].frozenFen)) || Number(rows[0].frozenFen)<=0)throw Error("financial_close_funding_binding_invalid");
  const b={...rows[0],frozenFen:Number(rows[0].frozenFen)};
  if((await tx.query("SELECT id FROM AgentRun WHERE billingJobId=?",b.jobId)).length!==1)throw Error("financial_close_binding_ambiguous");
  return b;
}
async function readSeal(tx:GrantSql,runId:string):Promise<{seal:Seal;digest:string}> {
  const rows=await tx.query<{sealJson:string;sealDigest:string}>("SELECT sealJson,sealDigest FROM RuntimeFinancialCloseSeal WHERE runId=?",runId);
  if(rows.length!==1 || closeHash(rows[0].sealJson)!==rows[0].sealDigest)throw Error("financial_close_seal_missing");
  return {seal:JSON.parse(rows[0].sealJson) as Seal,digest:rows[0].sealDigest};
}
/** Permanent local admission seal + retryable outbox are committed together.
 * No network, controller receipt, daemon call, or wallet write occurs here. */
export async function requestFinancialClose(db:GrantDatabase,runId:string,terminalStatus:Seal["terminalStatus"],now=Date.now(),model:ModelCloseInventoryAdapter=unavailableModelCloseInventory):Promise<string> {
  if(!["completed","failed","cancelled"].includes(terminalStatus) || !Number.isSafeInteger(now)||now<0)throw Error("financial_close_request_invalid");
  return db.transaction(async tx=>{
    if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",runId)!==1)throw Error("run_missing");
    await assertFinancialCloseSchema(tx);
    const existing=await tx.query("SELECT runId FROM RuntimeFinancialCloseSeal WHERE runId=?",runId);
    if(existing.length){const old=await readSeal(tx,runId);if(old.seal.terminalStatus!==terminalStatus)throw Error("financial_close_target_conflict");return old.digest;}
    const b=await binding(tx,runId),policy=await readRuntimeChargePolicy(tx,runId);
    if((await tx.query("SELECT runId FROM RuntimeBillingCloseIntent WHERE runId=?",runId)).length)throw Error("financial_close_already_prepared");
    if(!["queued","running","cancelling","failed","cancelled","completed"].includes(b.status))throw Error("financial_close_state_invalid");
    const seal:Seal={version:1,binding:b,inventoryJson:await closeInventory(tx,runId,model),revisionSetDigest:await runtimeRevisionSetDigest(tx,runId),policyDigest:closeHash(stableCloseJson(policy)),terminalStatus,sealedAtMs:now};
    return enqueueCloseObligations(tx,runId,stableCloseJson(seal));
  });
}
/** Called only after authority I/O and backing verification finish outside SQL.
 * Append-only: conflicting facts require investigation, never overwrite. */
export async function recordFinancialCloseWitness(db:GrantDatabase,verified:VerifiedCloseWitness,authorities:FinancialCloseAuthorityReader=unavailableFinancialCloseAuthorities):Promise<void> {
  const record=authenticatedCloseWitness(verified),p=record.payload;
  await db.transaction(async tx=>{
    if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",p.runId)!==1)throw Error("run_missing");
    reauthorizeCloseWitness(verified,(await currentAuthorities(tx,authorities)).closeWitnessKeys);
    await assertFinancialCloseSchema(tx);const {seal,digest}=await readSeal(tx,p.runId);
    if(p.sealDigest!==digest || p.issuedAtMs<seal.sealedAtMs)throw Error("financial_close_witness_binding_invalid");
    const old=await tx.query<{token:string}>("SELECT token FROM RuntimeFinancialCloseWitness WHERE runId=? AND fact=?",p.runId,p.fact);
    if(old.length){if(old[0].token!==record.token)throw Error("financial_close_witness_conflict");return;}
    await tx.execute("INSERT INTO RuntimeFinancialCloseWitness VALUES(?,?,?,?)",p.runId,p.fact,record.token,record.keyFingerprint);
  });
}
/** Fetch outbox in a short transaction, perform authority operations AFTER it
 * returns. Implementations MUST make (runId, sealDigest, fact) idempotent. */
export async function pendingFinancialCloseWork(tx:GrantSql):Promise<{runId:string;fact:CloseFact;requestJson:string}[]> {
  return tx.query("SELECT o.* FROM RuntimeFinancialCloseOutbox o LEFT JOIN RuntimeFinancialCloseWitness w ON w.runId=o.runId AND w.fact=o.fact WHERE w.runId IS NULL ORDER BY o.runId,o.fact");
}
/** Resumable outbox pump. A crash after an external operation but before receipt
 * recording retries the same idempotency identity. The operation MUST return a
 * signature with authoritative journal backing, not a local success boolean. */
export async function pumpFinancialCloseOutbox(db:GrantDatabase,operation:(request:Readonly<{runId:string;fact:CloseFact;requestJson:string}>)=>Promise<string>,registry:CloseWitnessRegistry,backing:CloseWitnessBacking,now=Date.now(),authorities:FinancialCloseAuthorityReader=unavailableFinancialCloseAuthorities):Promise<number> {
  const work=await db.transaction(pendingFinancialCloseWork);let done=0;
  for(const request of work){
    const token=await operation(Object.freeze({...request}));
    const verified=await verifyCloseWitness(token,registry,backing,now),p=authenticatedCloseWitness(verified).payload;
    if(p.runId!==request.runId || p.fact!==request.fact)throw Error("financial_close_outbox_response_mismatch");
    await recordFinancialCloseWitness(db,verified,authorities);done++;
  }
  return done;
}
/** Reauthenticate stored tokens + authoritative durable backing outside the DB
 * lock. This cannot turn arbitrary SQL rows or caller booleans into evidence. */
export async function loadVerifiedFinancialCloseWitnesses(db:GrantDatabase,runId:string,registry:CloseWitnessRegistry,backing:CloseWitnessBacking,now=Date.now()):Promise<readonly VerifiedCloseWitness[]> {
  const rows=await db.transaction(tx=>tx.query<{token:string}>("SELECT token FROM RuntimeFinancialCloseWitness WHERE runId=? ORDER BY fact",runId));
  return Promise.all(rows.map(r=>verifyCloseWitness(r.token,registry,backing,now)));
}
const validProofs=new WeakMap<object,{tx:GrantSql;runId:string;proofDigest:string;witnesses:readonly VerifiedCloseWitness[];outcomeTokens:readonly string[];authorities:FinancialCloseAuthorityReader}>();
/** Pass this capability only inside the same transaction to the shared guard.
 * No exported constructor; a caller boolean or JSON cannot bypass a guard. */
export type FinancialClosePermit=Readonly<object>;
export async function requireFinancialClosePermit(tx:GrantSql,permit:FinancialClosePermit|undefined,runId:string,proofDigest:string):Promise<void> {
  const record=permit && validProofs.get(permit);if(!record || record.tx!==tx || record.runId!==runId || record.proofDigest!==proofDigest)throw Error("financial_close_proof_required");
  const current=await currentAuthorities(tx,record.authorities);
  record.witnesses.forEach(w=>reauthorizeCloseWitness(w,current.closeWitnessKeys));
  for(const token of record.outcomeTokens)verifyExecutionOutcomeReceipt(token,current.outcomeKeys,Date.now());
}
async function verifiedTerminalOutcome(tx:GrantSql,seal:Seal,keys:ExecutionOutcomeKeyRegistry):Promise<string[]> {
  const dispatches=await tx.query<Record<string,unknown>>("SELECT * FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId=? ORDER BY dispatchId",seal.binding.runId);
  const grants=await tx.query<Record<string,unknown>>("SELECT * FROM AgentExecutionGrant WHERE runId=? ORDER BY revisionId",seal.binding.runId);
  // The signed outcome set must cover EVERY started grant, not just whatever
  // dispatch bindings happen to exist. Legacy/orphan claims cannot borrow a
  // different dispatch's valid outcome to become terminal.
  for(const grant of grants){
    const started=["claimed","unknown"].includes(String(grant.state)) || ["executionId","instance","startNonce","epoch","leaseUntil"].some(k=>grant[k]!==null);
    if(!started)continue;
    const matches=dispatches.filter(b=>b.dispatchId===grant.dispatchId && b.revisionId===grant.revisionId);
    if(matches.length!==1)throw Error("financial_close_started_grant_binding_missing");
    const match=matches[0];
    for(const field of ["runId","revisionId","dispatchId","userId","projectId","approvedContentDigest","executionId","instance","startNonce","epoch"]){
      if(grant[field]===null || stableCloseJson(grant[field])!==stableCloseJson(match[field]))throw Error("financial_close_started_grant_binding_mismatch");
    }
  }
  // Separate prestart-failure exception. The independent fence must cover the
  // exact frozen grant/dispatch identity sets; it cannot hide an orphan claim.
  const run=await tx.query<{status:string}>("SELECT status FROM AgentRun WHERE id=?",seal.binding.runId);
  if(seal.terminalStatus==="failed" && run[0]?.status==="failed" && await hasPrestartFence(tx,seal.binding.runId)){
    const rows=await tx.query<{userId:string;projectId:string;fenceId:string;inventoryJson:string;inventoryDigest:string;reason:string;protocol:string}>("SELECT userId,projectId,fenceId,inventoryJson,inventoryDigest,reason,protocol FROM RuntimePrestartFailureFence WHERE runId=?",seal.binding.runId);
    const f=rows[0];
    if(rows.length!==1 || f.userId!==seal.binding.userId || f.projectId!==seal.binding.projectId || f.reason!=="prestart_failure" || f.protocol!=="runtime-prestart-fence-v1" || closeHash(f.inventoryJson)!==f.inventoryDigest)throw Error("financial_prestart_outcome_unproven");
    const inventory=JSON.parse(f.inventoryJson);
    const refs=(values:Record<string,unknown>[],fields:string[])=>values.map(v=>stableCloseJson(Object.fromEntries(fields.map(k=>[k,v[k]])))).sort();
    if(inventory.schema!==1 || inventory.runId!==seal.binding.runId || inventory.userId!==seal.binding.userId || inventory.projectId!==seal.binding.projectId || inventory.outbox?.requestId!==f.fenceId || !Array.isArray(inventory.grants) || !Array.isArray(inventory.dispatches) || stableCloseJson(refs(inventory.grants,["revisionId","dispatchId"]))!==stableCloseJson(refs(grants,["revisionId","dispatchId"])) || stableCloseJson(refs(inventory.dispatches,["revisionId","dispatchId","executionId","epoch"]))!==stableCloseJson(refs(dispatches,["revisionId","dispatchId","executionId","epoch"])))throw Error("financial_prestart_outcome_unproven");
    return [];
  }
  if(!dispatches.length)throw Error("financial_terminal_outcome_missing");
  const tokens:string[]=[],statuses:string[]=[];
  for(const binding of dispatches){
    const receipts=await tx.query<{rawToken:string;seq:number|bigint;terminalStatus:string;payloadJson:string;payloadDigest:string;keyFingerprint:string;verification:string}>("SELECT rawToken,seq,terminalStatus,payloadJson,payloadDigest,keyFingerprint,verification FROM RuntimeExecutionOutcomeReceipt WHERE runId=? AND revisionId=? AND dispatchId=? ORDER BY seq DESC LIMIT 1",seal.binding.runId,String(binding.revisionId),String(binding.dispatchId));
    if(receipts.length!==1)throw Error("financial_terminal_outcome_missing");
    const record=authenticatedExecutionOutcome(verifyExecutionOutcomeReceipt(receipts[0].rawToken,keys,Date.now())),p=record.payload;
    for(const field of ["runId","revisionId","dispatchId","revision","userId","projectId","approvedContentDigest","requestDigest","deploymentId","signerId","kid","executionId","instance","startNonce","epoch"] as const){if(stableCloseJson(p[field])!==stableCloseJson(binding[field]))throw Error("financial_terminal_outcome_binding_invalid");}
    const receipt=receipts[0];
    if(record.keyFingerprint!==binding.keyFingerprint || receipt.keyFingerprint!==record.keyFingerprint || receipt.payloadJson!==record.payloadJson || receipt.payloadDigest!==record.payloadDigest || Number(receipt.seq)!==p.seq || receipt.terminalStatus!==p.terminalStatus || receipt.verification!==record.verification)throw Error("financial_terminal_outcome_binding_invalid");
    tokens.push(record.token);
    statuses.push(p.terminalStatus);
  }
  const terminal=statuses.includes("failed")?"failed":statuses.includes("cancelled")?"cancelled":"completed";
  if(terminal!==seal.terminalStatus)throw Error("financial_terminal_outcome_binding_invalid");
  return tokens;
}
export async function validateFinancialCloseProof(tx:GrantSql,runId:string,witnesses:readonly VerifiedCloseWitness[],model:ModelCloseInventoryAdapter=unavailableModelCloseInventory,authorities:FinancialCloseAuthorityReader=unavailableFinancialCloseAuthorities):Promise<FinancialClosePermit> {
  if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",runId)!==1)throw Error("run_missing");
  const currentAuthority=await currentAuthorities(tx,authorities);
  witnesses.forEach(w=>reauthorizeCloseWitness(w,currentAuthority.closeWitnessKeys));
  await assertFinancialCloseSchema(tx);const {seal,digest}=await readSeal(tx,runId);
  const current=await binding(tx,runId);
  if(stableCloseJson({...current,status:seal.binding.status})!==stableCloseJson(seal.binding) || (current.status!==seal.binding.status && current.status!==seal.terminalStatus))throw Error("financial_close_binding_changed");
  const oldInventory=JSON.parse(seal.inventoryJson),newInventory=JSON.parse(await closeInventory(tx,runId,model));
  const transitions=await tx.query<{revisionId:string;oldJson:string;newJson:string;proofDigest:string}>("SELECT revisionId,oldJson,newJson,proofDigest FROM RuntimeFinancialGrantTransition WHERE runId=?",runId);
  const recordedProof=await tx.query<{proofDigest:string}>("SELECT proofDigest FROM RuntimeFinancialCloseProof WHERE runId=?",runId);
  for(const t of transitions){
    const old=oldInventory.AgentExecutionGrant.find((g:Record<string,unknown>)=>g.revisionId===t.revisionId);
    const i=newInventory.AgentExecutionGrant.findIndex((g:Record<string,unknown>)=>g.revisionId===t.revisionId);
    if(!old || i<0 || stableCloseJson(old)!==t.oldJson || stableCloseJson(newInventory.AgentExecutionGrant[i])!==t.newJson || recordedProof.length!==1 || recordedProof[0].proofDigest!==t.proofDigest || !["issued","claimed","unknown"].includes(old.state) || stableCloseJson({...old,state:"terminal",terminalReason:"trusted_financial_close_v1"})!==t.newJson)throw Error("financial_close_transition_invalid");
    newInventory.AgentExecutionGrant[i]=old;
  }
  // The global issuer epoch may advance for unrelated runs; this run's frozen
  // dispatch identities cannot. The revocation witness must cover the old epoch.
  newInventory.issuerEpoch=oldInventory.issuerEpoch;
  if(stableCloseJson(newInventory)!==seal.inventoryJson || await runtimeRevisionSetDigest(tx,runId)!==seal.revisionSetDigest)throw Error("financial_close_inventory_changed");
  const records=witnesses.map(authenticatedCloseWitness), facts=new Set(records.map(r=>r.payload.fact));
  if(records.length!==CLOSE_FACTS.length || facts.size!==CLOSE_FACTS.length || CLOSE_FACTS.some(f=>!facts.has(f)))throw Error("financial_close_obligations_pending");
  for(const r of records){const p=r.payload;
    if(p.runId!==runId || p.sealDigest!==digest || p.issuedAtMs<seal.sealedAtMs)throw Error("financial_close_witness_binding_invalid");
    const stored=await tx.query<{token:string;fingerprint:string}>("SELECT token,fingerprint FROM RuntimeFinancialCloseWitness WHERE runId=? AND fact=?",runId,p.fact);
    if(stored.length!==1 || stored[0].token!==r.token || stored[0].fingerprint!==r.keyFingerprint)throw Error("financial_close_witness_changed");
    if(p.fact==="issuer_revoked" && p.highWater<Number(oldInventory.issuerEpoch[0].epoch))throw Error("financial_close_high_water_incomplete");
  }
  const policy=await readRuntimeChargePolicy(tx,runId);if(closeHash(stableCloseJson(policy))!==seal.policyDigest)throw Error("financial_close_policy_changed");
  const outcomeTokens=await verifiedTerminalOutcome(tx,seal,(await currentAuthorities(tx,authorities)).outcomeKeys);
  await model.validateObservations(tx,runId,digest);
  const metering=records.find(r=>r.payload.fact==="metering_final")!.payload;
  const actualFen=actualCustomerCharge(policy,metering.cpuMillis,metering.modelMicrofen,current.frozenFen);
  const proofJson=stableCloseJson({version:1,runId,sealDigest:digest,actualFen,outcomeTokens,witnesses:records.map(r=>({fact:r.payload.fact,token:r.token,keyFingerprint:r.keyFingerprint})).sort((a,b)=>a.fact.localeCompare(b.fact))});
  const proofDigest=closeHash(proofJson);
  const evidence=await tx.query<Record<string,unknown>>("SELECT * FROM RuntimeBillingCloseEvidence WHERE runId=?",runId);
  const expectedEvidence={runId,jobId:seal.binding.jobId,billId:seal.binding.billId,protocol:"dispatch-grant-v1",terminalStatus:seal.terminalStatus,mode:"settle",actualFen,reason:"trusted_financial_close_v1",revisionSetDigest:seal.revisionSetDigest,cleanupDigest:digest,fundingAuthority:"local",fundingControlBillId:"",amountSourceDigest:closeHash(stableCloseJson({policyDigest:seal.policyDigest,actualFen})),proofDigest};
  if(evidence.length>1 || (evidence.length===1 && stableCloseJson(evidence[0])!==stableCloseJson(expectedEvidence)))throw Error("financial_close_evidence_invalid");
  const existing=await tx.query<{proofJson:string}>("SELECT proofJson FROM RuntimeFinancialCloseProof WHERE runId=?",runId);
  if(existing.length && existing[0].proofJson!==proofJson)throw Error("financial_close_proof_conflict");
  if(!existing.length)await tx.execute("INSERT INTO RuntimeFinancialCloseProof VALUES(?,?,?)",runId,proofJson,proofDigest);
  const permit=Object.freeze({});validProofs.set(permit,{tx,runId,proofDigest,witnesses:[...witnesses],outcomeTokens,authorities});return permit;
}
/** Root integration passes the reviewed prepareRuntimeClose overload accepting
 * the exact permit. Default retains old guards and therefore denies active or
 * prestart cases until that seam is installed. No alternate intent writer. */
export async function finalizeFinancialClose(db:GrantDatabase,runId:string,witnesses:readonly VerifiedCloseWitness[],prepare:(tx:GrantSql,runId:string,permit:FinancialClosePermit)=>Promise<CloseIntent> = prepareRuntimeClose,model:ModelCloseInventoryAdapter=unavailableModelCloseInventory,authorities:FinancialCloseAuthorityReader=unavailableFinancialCloseAuthorities):Promise<CloseIntent> {
  return db.transaction(async tx=>{
    if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",runId)!==1)throw Error("run_missing");
    const permit=await validateFinancialCloseProof(tx,runId,witnesses,model,authorities),{seal,digest}=await readSeal(tx,runId);
    const proof=(await tx.query<{proofJson:string;proofDigest:string}>("SELECT proofJson,proofDigest FROM RuntimeFinancialCloseProof WHERE runId=?",runId))[0];
    const actualFen=JSON.parse(proof.proofJson).actualFen as number;
    const grants=await tx.query<Record<string,unknown>>("SELECT * FROM AgentExecutionGrant WHERE runId=? ORDER BY revisionId",runId);
    await requireFinancialClosePermit(tx,permit,runId,proof.proofDigest);
    for(const grant of grants){if(grant.state==="terminal")continue;
      const next={...grant,state:"terminal",terminalReason:"trusted_financial_close_v1"};
      await tx.execute("INSERT INTO RuntimeFinancialGrantTransition VALUES(?,?,?,?,?)",runId,String(grant.revisionId),stableCloseJson(grant),stableCloseJson(next),proof.proofDigest);
      if(await tx.execute("UPDATE AgentExecutionGrant SET state='terminal',terminalReason='trusted_financial_close_v1' WHERE runId=? AND revisionId=? AND state=? AND terminalReason IS ?",runId,String(grant.revisionId),String(grant.state),grant.terminalReason as string|null)!==1)throw Error("financial_close_grant_race");
    }
    if(await tx.execute("UPDATE AgentRun SET status=?,endedAt=COALESCE(endedAt,?) WHERE id=? AND status IN (?,?)",seal.terminalStatus,Date.now(),runId,seal.binding.status,seal.terminalStatus)!==1)throw Error("financial_close_terminal_race");
    const evidence=await tx.query<{proofDigest:string}>("SELECT proofDigest FROM RuntimeBillingCloseEvidence WHERE runId=?",runId);
    if(evidence.length){if(evidence[0].proofDigest!==proof.proofDigest)throw Error("financial_close_evidence_conflict");}
    else await tx.execute("INSERT INTO RuntimeBillingCloseEvidence VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",runId,seal.binding.jobId,seal.binding.billId,"dispatch-grant-v1",seal.terminalStatus,"settle",actualFen,"trusted_financial_close_v1",seal.revisionSetDigest,digest,"local","",closeHash(stableCloseJson({policyDigest:seal.policyDigest,actualFen})),proof.proofDigest);
    const intent=await prepare(tx,runId,permit);
    await requireFinancialClosePermit(tx,permit,runId,proof.proofDigest);
    return intent;
  });
}
