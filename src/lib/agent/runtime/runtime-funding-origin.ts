import {estimateFrozenFen,FEN_PER_CORE_HOUR} from "@/lib/money";
import {createHash} from "node:crypto";
import type {GrantSql} from "./a1-execution-grant-store";
import {assertNoRuntimeCloseIntent} from "./runtime-billing-close-intent";
import {assertProvenanceSchemaReady} from "./runtime-execution-provenance";
import {productionEvidenceMatches,readProductionFundingAuthority} from "./runtime-funding-authority";

export const FUNDING_TABLE_DDLS = [
 `CREATE TABLE IF NOT EXISTS RuntimeFundingEpoch (
 epochId TEXT NOT NULL PRIMARY KEY, protocol TEXT NOT NULL CHECK(protocol='local-funding-origin-v1'),
 authority TEXT NOT NULL CHECK(authority='local'), scopeJson TEXT NOT NULL, evidenceJson TEXT NOT NULL,
 evidenceDigest TEXT NOT NULL CHECK(length(evidenceDigest)=64), state TEXT NOT NULL CHECK(state IN ('active','quarantined'))
)`,
 `CREATE TABLE IF NOT EXISTS RuntimeFundingOrigin (
 runId TEXT NOT NULL PRIMARY KEY, jobId TEXT NOT NULL, userId TEXT NOT NULL, projectId TEXT NOT NULL,
 epochId TEXT NOT NULL, protocol TEXT NOT NULL CHECK(protocol='local-funding-origin-v1'), authority TEXT NOT NULL CHECK(authority='local')
)`,
 `CREATE TABLE IF NOT EXISTS RuntimeFundingDecision (
 runId TEXT NOT NULL PRIMARY KEY, jobId TEXT NOT NULL, userId TEXT NOT NULL, projectId TEXT NOT NULL, epochId TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('local_freeze','no_funds_close')), billId TEXT, freezeLedgerId TEXT,
 amountFen BIGINT NOT NULL CHECK(typeof(amountFen)='integer' AND amountFen>=0 AND amountFen<=9007199254740991), requestDigest TEXT NOT NULL CHECK(length(requestDigest)=64), payloadDigest TEXT NOT NULL CHECK(length(payloadDigest)=64),
 CHECK((kind='local_freeze' AND billId IS NOT NULL AND freezeLedgerId IS NOT NULL AND amountFen>0) OR (kind='no_funds_close' AND billId IS NULL AND freezeLedgerId IS NULL AND amountFen=0))
)`,
] as const;
export const FUNDING_INDEX_DDLS = [
 `CREATE UNIQUE INDEX IF NOT EXISTS RuntimeFundingOrigin_jobId_key ON RuntimeFundingOrigin(jobId)`,
 `CREATE UNIQUE INDEX IF NOT EXISTS RuntimeFundingDecision_jobId_key ON RuntimeFundingDecision(jobId)`,
 `CREATE UNIQUE INDEX IF NOT EXISTS RuntimeFundingDecision_billId_key ON RuntimeFundingDecision(billId)`,
 `CREATE UNIQUE INDEX IF NOT EXISTS RuntimeFundingDecision_freezeLedgerId_key ON RuntimeFundingDecision(freezeLedgerId)`,
] as const;
export const FUNDING_TRIGGER_DDLS = [
 `CREATE TRIGGER IF NOT EXISTS RuntimeFundingEpoch_no_delete BEFORE DELETE ON RuntimeFundingEpoch BEGIN SELECT RAISE(ABORT,'funding_epoch_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimeFundingEpoch_no_update BEFORE UPDATE ON RuntimeFundingEpoch WHEN NEW.epochId IS NOT OLD.epochId OR NEW.protocol IS NOT OLD.protocol OR NEW.authority IS NOT OLD.authority OR NEW.scopeJson IS NOT OLD.scopeJson OR NEW.evidenceJson IS NOT OLD.evidenceJson OR NEW.evidenceDigest IS NOT OLD.evidenceDigest OR NOT (OLD.state='active' AND NEW.state='quarantined') BEGIN SELECT RAISE(ABORT,'funding_epoch_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimeFundingEpoch_no_replace BEFORE INSERT ON RuntimeFundingEpoch WHEN EXISTS(SELECT 1 FROM RuntimeFundingEpoch WHERE epochId=NEW.epochId) BEGIN SELECT RAISE(ABORT,'funding_epoch_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimeFundingOrigin_no_delete BEFORE DELETE ON RuntimeFundingOrigin BEGIN SELECT RAISE(ABORT,'funding_origin_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimeFundingOrigin_no_update BEFORE UPDATE ON RuntimeFundingOrigin BEGIN SELECT RAISE(ABORT,'funding_origin_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimeFundingOrigin_no_replace BEFORE INSERT ON RuntimeFundingOrigin WHEN EXISTS(SELECT 1 FROM RuntimeFundingOrigin WHERE runId=NEW.runId OR jobId=NEW.jobId) BEGIN SELECT RAISE(ABORT,'funding_origin_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimeFundingDecision_no_delete BEFORE DELETE ON RuntimeFundingDecision BEGIN SELECT RAISE(ABORT,'funding_decision_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimeFundingDecision_no_update BEFORE UPDATE ON RuntimeFundingDecision BEGIN SELECT RAISE(ABORT,'funding_decision_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimeFundingDecision_no_replace BEFORE INSERT ON RuntimeFundingDecision WHEN EXISTS(SELECT 1 FROM RuntimeFundingDecision WHERE runId=NEW.runId OR jobId=NEW.jobId OR (NEW.billId IS NOT NULL AND billId=NEW.billId) OR (NEW.freezeLedgerId IS NOT NULL AND freezeLedgerId=NEW.freezeLedgerId)) BEGIN SELECT RAISE(ABORT,'funding_decision_immutable'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimeFundingOrigin_binding BEFORE INSERT ON RuntimeFundingOrigin WHEN NOT EXISTS(SELECT 1 FROM AgentRun r WHERE r.id=NEW.runId AND r.userId=NEW.userId AND r.projectId=NEW.projectId AND r.billingJobId IS NULL AND r.status='waiting_for_approval' AND r.startedAt IS NULL AND r.cancelRequestedAt IS NULL AND r.workerLeaseToken IS NULL AND r.attempt=0) OR NEW.jobId<>('ar_'||NEW.runId) OR EXISTS(SELECT 1 FROM Job WHERE id=NEW.jobId) OR NOT EXISTS(SELECT 1 FROM RuntimeFundingEpoch WHERE epochId=NEW.epochId) BEGIN SELECT RAISE(ABORT,'funding_origin_binding'); END`,
 `CREATE TRIGGER IF NOT EXISTS RuntimeFundingDecision_binding BEFORE INSERT ON RuntimeFundingDecision WHEN NOT EXISTS(SELECT 1 FROM RuntimeFundingOrigin o WHERE o.runId=NEW.runId AND o.jobId=NEW.jobId AND o.userId=NEW.userId AND o.projectId=NEW.projectId AND o.epochId=NEW.epochId) OR (NEW.kind='no_funds_close' AND EXISTS(SELECT 1 FROM TaskBill WHERE jobId=NEW.jobId)) OR (NEW.kind='local_freeze' AND NOT EXISTS(SELECT 1 FROM TaskBill b JOIN WalletLedger l ON l.id=NEW.freezeLedgerId WHERE b.id=NEW.billId AND b.jobId=NEW.jobId AND b.userId=NEW.userId AND b.status='running' AND b.billingAuthority='local' AND b.controlBillId='' AND b.frozenFen=NEW.amountFen AND l.billId=b.id AND l.userId=NEW.userId AND l.kind='freeze' AND l.amountFen=NEW.amountFen)) BEGIN SELECT RAISE(ABORT,'funding_decision_binding'); END`,
] as const;
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const normalize=(s:string)=>s.replace(/\bIF\s+NOT\s+EXISTS\b/i,"").replace(/\s+/g," ").trim().replace(/;$/,"");
function fail(code:string):never{throw Error(code);}
function canonical(value:unknown):string {
 if(value===null || typeof value==="boolean" || typeof value==="string")return JSON.stringify(value);
 if(typeof value==="number" && Number.isSafeInteger(value))return JSON.stringify(value);
 if(Array.isArray(value))return `[${value.map(canonical).join(",")}]`;
 if(value && typeof value==="object") {const record=value as Record<string,unknown>;return `{${Object.keys(record).sort().map(k=>`${JSON.stringify(k)}:${canonical(record[k])}`).join(",")}}`;}
 return fail("funding_epoch_invalid");
}
export async function assertFundingSchemaReady(tx:GrantSql):Promise<void>{
 const names=["RuntimeFundingEpoch","RuntimeFundingOrigin","RuntimeFundingDecision"];
 const objects:[string,string,string][]=[...FUNDING_TABLE_DDLS.map((x,i)=>["table",names[i],x] as [string,string,string]),...FUNDING_INDEX_DDLS.map(x=>["index",x.split(" ")[6],x] as [string,string,string]),...FUNDING_TRIGGER_DDLS.map(x=>["trigger",x.split(" ")[5],x] as [string,string,string])];
 for(const [type,name,sql] of objects){const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",type,name);if(rows.length!==1||!rows[0].sql||normalize(rows[0].sql)!==normalize(sql))fail("funding_schema_not_ready");}
}
export type FundingEpochClaim={epochId:string;protocol:"local-funding-origin-v1";authority:"local";scopeJson:string;evidenceJson:string;evidenceDigest:string};
export type FundingEpochAttestation={epochId:string;protocol:"local-funding-origin-v1";authority:"local";scopeJson:string;evidenceDigest:string;authorized:true};
/** Fixture verifier remains injectable only under the test gate.
 * Production uses hardwired pin match via runtime-funding-authority (no callback, no enable switch). */
export type FundingEpochVerifier=(claim:Readonly<FundingEpochClaim>)=>Promise<FundingEpochAttestation>;
export type FundingFixtureOptions={testOnlyVerifier?:FundingEpochVerifier};
type Epoch=FundingEpochClaim & {state:string};
export function fundingEpochDigest(input:Omit<FundingEpochClaim,"evidenceDigest">):string {return hash(JSON.stringify({epochId:input.epochId,protocol:input.protocol,authority:input.authority,scopeJson:input.scopeJson,evidenceJson:input.evidenceJson}));}
async function trustedEpoch(tx:GrantSql,epochId:string,userId:string,projectId:string,options?:FundingFixtureOptions):Promise<void>{
 const fixtureOk=process.env.NODE_ENV==="test" && process.env.BIOGENIUS_TEST_MODE==="1" && process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE==="1" && typeof options?.testOnlyVerifier==="function";
 const rows=await tx.query<Epoch>("SELECT * FROM RuntimeFundingEpoch WHERE epochId=?",epochId);if(rows.length!==1)fail("funding_epoch_missing");const e=rows[0];
 if(e.state!=="active"||e.protocol!=="local-funding-origin-v1"||e.authority!=="local"||!e.epochId||fundingEpochDigest(e)!==e.evidenceDigest)fail("funding_epoch_invalid");
 let scope:unknown,evidence:unknown;try{scope=JSON.parse(e.scopeJson);evidence=JSON.parse(e.evidenceJson);}catch{return fail("funding_epoch_invalid");}
 if(!scope||typeof scope!=="object"||Array.isArray(scope)||!evidence||typeof evidence!=="object"||Array.isArray(evidence))fail("funding_epoch_invalid");
 const sc=scope as Record<string,unknown>,ev=evidence as Record<string,unknown>;
 if(sc.version!==1||sc.userId!==userId||sc.projectId!==projectId||canonical(sc)!==e.scopeJson||canonical(ev)!==e.evidenceJson||typeof ev.deploymentId!=="string"||!ev.deploymentId||typeof ev.verificationRecordId!=="string"||!ev.verificationRecordId||ev.oldEntrypointsDisabled!==true||ev.inFlightReconciled!==true)fail("funding_epoch_invalid");
 const claim:FundingEpochClaim={epochId:e.epochId,protocol:e.protocol,authority:e.authority,scopeJson:e.scopeJson,evidenceJson:e.evidenceJson,evidenceDigest:e.evidenceDigest};
 if(fixtureOk){
  const a=await options!.testOnlyVerifier!(Object.freeze(claim));
  if(!a||a.authorized!==true||a.epochId!==claim.epochId||a.protocol!==claim.protocol||a.authority!==claim.authority||a.scopeJson!==claim.scopeJson||a.evidenceDigest!==claim.evidenceDigest)fail("funding_epoch_unverified");
  return;
 }
 const authority=readProductionFundingAuthority();
 if(!authority||!productionEvidenceMatches(ev,authority)||process.env.BIOGENIUS_FUNDING_EPOCH_DIGEST!==claim.evidenceDigest)fail("funding_epoch_unverified");
}
export type FundingOrigin={runId:string;jobId:string;userId:string;projectId:string;epochId:string;protocol:"local-funding-origin-v1";authority:"local"};
export type FundingDecision=FundingOrigin & {kind:"local_freeze"|"no_funds_close";billId:string|null;freezeLedgerId:string|null;amountFen:number;requestDigest:string;payloadDigest:string};
async function lock(tx:GrantSql,runId:string):Promise<void>{if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",runId)!==1)fail("funding_run_missing");await assertFundingSchemaReady(tx);}
/** Only call immediately after creating a new AgentRun in the same caller-owned transaction.
 * The schema alone cannot prove that a pre-existing run was not backfilled. */
export async function insertNewFundingOrigin(tx:GrantSql,input:{runId:string;jobId:string;userId:string;projectId:string;epochId:string},options?:FundingFixtureOptions):Promise<FundingOrigin>{
 await lock(tx,input.runId);await trustedEpoch(tx,input.epochId,input.userId,input.projectId,options);
 const runs=await tx.query<{userId:string;projectId:string;billingJobId:string|null;status:string;startedAt:unknown;cancelRequestedAt:unknown;workerLeaseToken:string|null;attempt:number|bigint}>("SELECT userId,projectId,billingJobId,status,startedAt,cancelRequestedAt,workerLeaseToken,attempt FROM AgentRun WHERE id=?",input.runId);
 if(runs.length!==1||runs[0].userId!==input.userId||runs[0].projectId!==input.projectId||runs[0].billingJobId!==null||runs[0].status!=="waiting_for_approval"||runs[0].startedAt!==null||runs[0].cancelRequestedAt!==null||runs[0].workerLeaseToken!==null||Number(runs[0].attempt)!==0||input.jobId!==`ar_${input.runId}`||(await tx.query("SELECT id FROM Job WHERE id=?",input.jobId)).length)fail("funding_origin_binding_invalid");
 await tx.execute("INSERT INTO RuntimeFundingOrigin VALUES (?,?,?,?,?,'local-funding-origin-v1','local')",input.runId,input.jobId,input.userId,input.projectId,input.epochId);
 return {...input,protocol:"local-funding-origin-v1",authority:"local"};
}
async function origin(tx:GrantSql,runId:string,options?:FundingFixtureOptions):Promise<FundingOrigin>{
 const rows=await tx.query<FundingOrigin>("SELECT * FROM RuntimeFundingOrigin WHERE runId=?",runId);if(rows.length!==1)fail("funding_origin_missing");
 const o=rows[0];if(o.protocol!=="local-funding-origin-v1"||o.authority!=="local"||o.jobId!==`ar_${o.runId}`)fail("funding_origin_binding_invalid");
 const runs=await tx.query<{userId:string;projectId:string;billingJobId:string|null}>("SELECT userId,projectId,billingJobId FROM AgentRun WHERE id=?",runId);
 if(runs.length!==1||runs[0].userId!==o.userId||runs[0].projectId!==o.projectId||(runs[0].billingJobId!==null && runs[0].billingJobId!==o.jobId))fail("funding_origin_binding_invalid");
 await trustedEpoch(tx,o.epochId,o.userId,o.projectId,options);return o;
}
export type FundingFreezeRequest={pipelinePriceFen:number;cpus:number;timeSec:number;tokenEstimateFen?:number};
export type FundingDecisionInput={kind:"local_freeze";billId:string;freezeLedgerId:string;amountFen:number;request:FundingFreezeRequest}|{kind:"no_funds_close";billId:null;freezeLedgerId:null;amountFen:0};
function freezeRequest(o:FundingOrigin,input:FundingFreezeRequest):{digest:string;estimate:number} {
 const token=input.tokenEstimateFen??0;
 if(![input.pipelinePriceFen,input.cpus,input.timeSec,token].every(Number.isSafeInteger)||input.pipelinePriceFen<0||input.cpus<1||input.timeSec<0||token<0||!Number.isSafeInteger(input.cpus*input.timeSec)||!Number.isSafeInteger(input.cpus*input.timeSec*FEN_PER_CORE_HOUR))fail("funding_request_invalid");
 const estimate=estimateFrozenFen({pipelinePriceFen:input.pipelinePriceFen,cpus:input.cpus,timeSec:input.timeSec,tokenEstimateFen:token});
 if(!Number.isSafeInteger(estimate)||estimate<=0)fail("funding_request_invalid");
 return {estimate,digest:hash(JSON.stringify({schema:1,kind:"local_freeze",runId:o.runId,jobId:o.jobId,userId:o.userId,projectId:o.projectId,epochId:o.epochId,protocol:o.protocol,authority:o.authority,pipelinePriceFen:input.pipelinePriceFen,cpus:input.cpus,timeSec:input.timeSec,tokenEstimateFen:token}))};
}
function requestDigest(o:FundingOrigin,input:FundingDecisionInput):string {
 if(input.kind==="no_funds_close")return hash(JSON.stringify({schema:1,kind:"no_funds_close",runId:o.runId,jobId:o.jobId,userId:o.userId,projectId:o.projectId,epochId:o.epochId,protocol:o.protocol,authority:o.authority}));
 const r=freezeRequest(o,input.request);if(r.estimate!==input.amountFen)fail("funding_request_amount_mismatch");return r.digest;
}
function payload(o:FundingOrigin,d:{kind:"local_freeze"|"no_funds_close";billId:string|null;freezeLedgerId:string|null;amountFen:number;requestDigest:string}):string{return JSON.stringify({runId:o.runId,jobId:o.jobId,userId:o.userId,projectId:o.projectId,epochId:o.epochId,protocol:o.protocol,authority:o.authority,kind:d.kind,billId:d.billId,freezeLedgerId:d.freezeLedgerId,amountFen:d.amountFen,requestDigest:d.requestDigest});}
type Stored={runId:string;jobId:string;userId:string;projectId:string;epochId:string;kind:FundingDecision["kind"];billId:string|null;freezeLedgerId:string|null;amountFen:number|bigint;requestDigest:string;payloadDigest:string};
async function read(tx:GrantSql,o:FundingOrigin):Promise<FundingDecision|null>{
 const rows=await tx.query<Stored>("SELECT * FROM RuntimeFundingDecision WHERE runId=?",o.runId);if(!rows.length)return null;if(rows.length!==1)fail("funding_decision_corrupt");const d=rows[0],n=Number(d.amountFen);
 if(!Number.isSafeInteger(n)||n<0 || d.jobId!==o.jobId || d.userId!==o.userId || d.projectId!==o.projectId || d.epochId!==o.epochId || !["local_freeze","no_funds_close"].includes(d.kind) || (d.kind==="local_freeze" ? (!d.billId||!d.freezeLedgerId||n<1) : (d.billId!==null||d.freezeLedgerId!==null||n!==0)))fail("funding_decision_corrupt");
 const bindings=await tx.query<{runUser:string;runProject:string;runPlan:string|null;billingJobId:string|null;jobUser:string;jobProject:string;jobPlan:string|null;adapter:string;externalId:string}>(`SELECT r.userId AS runUser,r.projectId AS runProject,r.planId AS runPlan,r.billingJobId,j.userId AS jobUser,j.projectId AS jobProject,j.planId AS jobPlan,j.adapter,j.externalId FROM AgentRun r JOIN Job j ON j.id=? WHERE r.id=?`,o.jobId,o.runId);
 if(bindings.length!==1||bindings[0].runUser!==o.userId||bindings[0].runProject!==o.projectId||bindings[0].billingJobId!==o.jobId||bindings[0].jobUser!==o.userId||bindings[0].jobProject!==o.projectId||bindings[0].runPlan!==bindings[0].jobPlan||bindings[0].adapter!=="agent-runtime"||bindings[0].externalId!==`agent-runtime:${o.runId}`)fail("funding_decision_binding_invalid");
 if(d.kind==="local_freeze"){
  const refs=await tx.query<{frozenFen:number|bigint;amountFen:number|bigint}>(`SELECT b.frozenFen,l.amountFen FROM TaskBill b JOIN WalletLedger l ON l.id=? WHERE b.id=? AND b.jobId=? AND b.userId=? AND b.billingAuthority='local' AND b.controlBillId='' AND l.billId=b.id AND l.userId=b.userId AND l.kind='freeze'`,d.freezeLedgerId,d.billId,o.jobId,o.userId);
  if(refs.length!==1||Number(refs[0].frozenFen)!==n||Number(refs[0].amountFen)!==n)fail("funding_decision_binding_invalid");
 }else if((await tx.query("SELECT id FROM TaskBill WHERE jobId=?",o.jobId)).length)fail("funding_decision_binding_invalid");
 const result:FundingDecision={...o,kind:d.kind,billId:d.billId,freezeLedgerId:d.freezeLedgerId,amountFen:n,requestDigest:d.requestDigest,payloadDigest:d.payloadDigest};if(!/^[0-9a-f]{64}$/.test(d.requestDigest)||hash(payload(o,result))!==d.payloadDigest)fail("funding_decision_corrupt");return result;
}
export async function readFundingOrigin(tx:GrantSql,runId:string,options?:FundingFixtureOptions):Promise<FundingOrigin>{await lock(tx,runId);return origin(tx,runId,options);}
export async function readFundingDecision(tx:GrantSql,runId:string,options?:FundingFixtureOptions):Promise<FundingDecision|null>{await lock(tx,runId);return read(tx,await origin(tx,runId,options));}
/** Audit-only replay for an already atomically completed zero-charge close.
 * This never authorizes a prepared intent or a new wallet movement. */
export async function readCompletedNeverStartedFundingDecision(tx:GrantSql,runId:string):Promise<FundingDecision>{
 await lock(tx,runId);
 const closed=await tx.query<{billId:string}>(`SELECT i.billId FROM RuntimeBillingCloseIntent i JOIN TaskBill b ON b.id=i.billId
 WHERE i.runId=? AND i.state='completed' AND i.reason='never_started_cancel' AND i.mode='settle' AND i.actualFen=0
 AND i.authority='local' AND i.controlBillId='' AND b.status='settled' AND b.actualFen=0`,runId);
 if(closed.length!==1)fail("funding_completed_close_required");
 const origins=await tx.query<FundingOrigin>("SELECT * FROM RuntimeFundingOrigin WHERE runId=?",runId);
 if(origins.length!==1||origins[0].runId!==runId||origins[0].protocol!=="local-funding-origin-v1"||origins[0].authority!=="local"||origins[0].jobId!==`ar_${runId}`)fail("funding_origin_binding_invalid");
 const decision=await read(tx,origins[0]);
 if(!decision||decision.kind!=="local_freeze"||decision.billId!==closed[0].billId)fail("funding_decision_binding_invalid");
 const settlements=await tx.query<{kind:string;amountFen:number|bigint;userId:string}>("SELECT kind,amountFen,userId FROM WalletLedger WHERE billId=? AND kind IN ('settle','forfeit')",decision.billId);
 if(settlements.length!==1||settlements[0].kind!=="settle"||Number(settlements[0].amountFen)!==0||settlements[0].userId!==decision.userId)fail("funding_completed_close_required");
 return decision;
}
/** Must be called in the SAME transaction as wallet/bill/ledger mutations.
 * Absence of a bill is not production proof: the full guarded protocol and
 * authoritative epoch must be deployed before no_funds_close can be used. */
export async function recordFundingDecision(tx:GrantSql,runId:string,input:FundingDecisionInput,options?:FundingFixtureOptions):Promise<FundingDecision>{
 await lock(tx,runId);const o=await origin(tx,runId,options);
 if(!Number.isSafeInteger(input.amountFen)||input.amountFen<0 || (input.kind==="local_freeze" ? (!input.billId||!input.freezeLedgerId||input.amountFen===0) : (input.kind!=="no_funds_close"||input.billId!==null||input.freezeLedgerId!==null||input.amountFen!==0)))fail("funding_decision_invalid");
 const reqDigest=requestDigest(o,input),digest=hash(payload(o,{...input,requestDigest:reqDigest})),old=await read(tx,o);if(old){if(old.payloadDigest!==digest)fail("funding_decision_conflict");return old;}
 const r=await tx.query<{userId:string;projectId:string;billingJobId:string|null;status:string;planId:string|null;startedAt:unknown;cancelRequestedAt:unknown;workerLeaseToken:string|null;workerLeaseUntil:unknown;attempt:number|bigint}>("SELECT userId,projectId,billingJobId,status,planId,startedAt,cancelRequestedAt,workerLeaseToken,workerLeaseUntil,attempt FROM AgentRun WHERE id=?",runId);
 const jobs=await tx.query<{userId:string;projectId:string;planId:string|null;adapter:string;externalId:string}>("SELECT userId,projectId,planId,adapter,externalId FROM Job WHERE id=?",o.jobId);
 if(r.length!==1||jobs.length!==1||r[0].userId!==o.userId||r[0].projectId!==o.projectId||r[0].billingJobId!==o.jobId||jobs[0].userId!==o.userId||jobs[0].projectId!==o.projectId||jobs[0].planId!==r[0].planId||jobs[0].adapter!=="agent-runtime"||jobs[0].externalId!==`agent-runtime:${runId}`)fail("funding_decision_binding_invalid");
 await assertNoRuntimeCloseIntent(tx,{runId:o.runId,jobId:o.jobId,...(input.billId?{billId:input.billId}:{})});
 if(input.kind==="local_freeze") {
  if(r[0].status!=="approving"||r[0].cancelRequestedAt!==null||r[0].startedAt!==null||r[0].workerLeaseToken!==null||r[0].workerLeaseUntil!==null||Number(r[0].attempt)!==0)fail("funding_not_approving");
  const bills=await tx.query<{id:string;userId:string;frozenFen:number|bigint;status:string;billingAuthority:string;controlBillId:string}>("SELECT id,userId,frozenFen,status,billingAuthority,controlBillId FROM TaskBill WHERE jobId=?",o.jobId);
  const ledgers=await tx.query<{id:string;userId:string;billId:string;kind:string;amountFen:number|bigint}>("SELECT id,userId,billId,kind,amountFen FROM WalletLedger WHERE billId=?",input.billId);
  if(bills.length!==1||bills[0].id!==input.billId||bills[0].userId!==o.userId||bills[0].status!=="running"||bills[0].billingAuthority!=="local"||bills[0].controlBillId!==""||Number(bills[0].frozenFen)!==input.amountFen||ledgers.length!==1||ledgers[0].id!==input.freezeLedgerId||ledgers[0].userId!==o.userId||ledgers[0].billId!==input.billId||ledgers[0].kind!=="freeze"||Number(ledgers[0].amountFen)!==input.amountFen)fail("funding_freeze_evidence_invalid");
 } else {
  await assertProvenanceSchemaReady(tx);
  const markers=await tx.query<{state:string;userId:string;projectId:string;protocol:string}>("SELECT state,userId,projectId,protocol FROM RuntimeExecutionProvenance WHERE runId=?",runId);
  if(!["approving","cancelling","queued"].includes(r[0].status)||r[0].cancelRequestedAt===null||r[0].startedAt!==null||r[0].workerLeaseToken!==null||r[0].workerLeaseUntil!==null||Number(r[0].attempt)!==0||markers.length!==1||markers[0].state!=="pristine"||markers[0].userId!==o.userId||markers[0].projectId!==o.projectId||markers[0].protocol!=="dispatch-provenance-v1")fail("funding_no_funds_ineligible");
  if((await tx.query("SELECT id FROM TaskBill WHERE jobId=?",o.jobId)).length)fail("funding_no_funds_ineligible");
  // A freeze ledger with no surviving bill cannot be bound to any job; fail
  // closed for this user rather than infer that it belongs elsewhere.
  if((await tx.query("SELECT l.id FROM WalletLedger l LEFT JOIN TaskBill b ON b.id=l.billId WHERE l.userId=? AND l.kind='freeze' AND (l.billId IS NULL OR b.id IS NULL) LIMIT 1",o.userId)).length)fail("funding_no_funds_ineligible");
 }
 await tx.execute("INSERT INTO RuntimeFundingDecision VALUES (?,?,?,?,?,?,?,?,?,?,?)",o.runId,o.jobId,o.userId,o.projectId,o.epochId,input.kind,input.billId,input.freezeLedgerId,input.amountFen,reqDigest,digest);return (await read(tx,o))!;
}
