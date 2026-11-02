import type {FinancialClosePermit} from "./runtime-close-producer";
import { hasPrestartFence } from "./runtime-prestart-failure-close";
import { createHash } from "node:crypto";
import type { GrantSql } from "./a1-execution-grant-store";
import { assertGrantSchemaReady } from "./a1-execution-grant-schema";

export const CLOSE_EVIDENCE_DDL = `CREATE TABLE IF NOT EXISTS RuntimeBillingCloseEvidence (
 runId TEXT NOT NULL PRIMARY KEY, jobId TEXT NOT NULL, billId TEXT NOT NULL,
 protocol TEXT NOT NULL CHECK(protocol = 'dispatch-grant-v1'),
 terminalStatus TEXT NOT NULL CHECK(terminalStatus IN ('completed','failed','cancelled')),
 mode TEXT NOT NULL CHECK(mode IN ('settle','forfeit')),
 actualFen INTEGER NOT NULL CHECK(actualFen >= 0), reason TEXT NOT NULL CHECK(length(reason) > 0),
 revisionSetDigest TEXT NOT NULL CHECK(length(revisionSetDigest) = 64), cleanupDigest TEXT NOT NULL CHECK(length(cleanupDigest) = 64),
 fundingAuthority TEXT NOT NULL CHECK(fundingAuthority IN ('local','control')), fundingControlBillId TEXT NOT NULL,
 amountSourceDigest TEXT NOT NULL CHECK(length(amountSourceDigest) = 64), proofDigest TEXT NOT NULL CHECK(length(proofDigest) = 64)
)`;
export const CLOSE_INTENT_DDL = `CREATE TABLE IF NOT EXISTS RuntimeBillingCloseIntent (
 runId TEXT NOT NULL PRIMARY KEY, jobId TEXT NOT NULL, billId TEXT NOT NULL,
 authority TEXT NOT NULL CHECK(authority IN ('local','control')), controlBillId TEXT NOT NULL,
 mode TEXT NOT NULL CHECK(mode IN ('settle','forfeit')), actualFen INTEGER NOT NULL CHECK(actualFen >= 0),
 reason TEXT NOT NULL CHECK(length(reason) > 0), evidenceDigest TEXT NOT NULL CHECK(length(evidenceDigest) = 64), payloadDigest TEXT NOT NULL CHECK(length(payloadDigest) = 64),
 state TEXT NOT NULL CHECK(state IN ('prepared','external_unknown','completed'))
)`;

export const CLOSE_INDEX_DDLS = [
  "CREATE UNIQUE INDEX IF NOT EXISTS RuntimeBillingCloseEvidence_jobId_key ON RuntimeBillingCloseEvidence(jobId)",
  "CREATE UNIQUE INDEX IF NOT EXISTS RuntimeBillingCloseEvidence_billId_key ON RuntimeBillingCloseEvidence(billId)",
  "CREATE UNIQUE INDEX IF NOT EXISTS RuntimeBillingCloseIntent_jobId_key ON RuntimeBillingCloseIntent(jobId)",
  "CREATE UNIQUE INDEX IF NOT EXISTS RuntimeBillingCloseIntent_billId_key ON RuntimeBillingCloseIntent(billId)",
] as const;
type Mode = "settle" | "forfeit";
type Payload = {runId:string;jobId:string;billId:string;authority:"local"|"control";controlBillId:string;mode:Mode;actualFen:number;reason:string;evidenceDigest:string};
export type CloseIntent = Payload & {payloadDigest:string;state:"prepared"|"external_unknown"|"completed"};
type Evidence = {runId:string;jobId:string;billId:string;protocol:string;terminalStatus:string;mode:Mode;actualFen:number;reason:string;revisionSetDigest:string;cleanupDigest:string;fundingAuthority:string;fundingControlBillId:string;amountSourceDigest:string;proofDigest:string};
type Row = {runId:string;jobId:string;billId:string;runStatus:string;runUserId:string;runProjectId:string;runPlanId:string|null;jobUserId:string;jobProjectId:string;jobPlanId:string|null;adapter:string;externalId:string;workflowMetaJson:string;billUserId:string;billStatus:string;authority:string;controlBillId:string;frozenFen:number};
function hash(value:unknown):string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function normalize(sql:string):string { return sql.toLowerCase().replace(/if\s+not\s+exists/g,"").replace(/[\s"`\[\];]/g,""); }
function fail(code:string):never { throw new Error(code); }
async function ready(tx:GrantSql):Promise<void> {
  for(const [name,ddl] of [["RuntimeBillingCloseEvidence",CLOSE_EVIDENCE_DDL],["RuntimeBillingCloseIntent",CLOSE_INTENT_DDL]] as const) {
    const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type='table' AND name=?",name);
    if(rows.length!==1 || !rows[0].sql || normalize(rows[0].sql)!==normalize(ddl)) fail("close_schema_not_ready");
  }
  for(const ddl of CLOSE_INDEX_DDLS) {
    const name=ddl.split(" ")[6];
    const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type='index' AND name=?",name);
    if(rows.length!==1 || !rows[0].sql || normalize(rows[0].sql)!==normalize(ddl)) fail("close_schema_not_ready");
  }
}
/** Call only after the caller has classified this as runtime; it does not start a transaction. */
export async function assertNoRuntimeCloseIntent(tx:GrantSql, binding:{runId:string;jobId?:string;billId?:string}):Promise<void> {
  await ready(tx);
  const rows=await tx.query<{runId:string}>("SELECT runId FROM RuntimeBillingCloseIntent WHERE runId=? OR jobId=? OR billId=?",binding.runId,binding.jobId??null,binding.billId??null);
  if(rows.length) fail("runtime_close_fenced");
}
/** Digest all persisted revisions in stable order; trusted producer must use this exact snapshot. */
export async function runtimeRevisionSetDigest(tx:GrantSql,runId:string):Promise<string> {
  const rows=await tx.query<{id:string;revision:number|bigint;status:string}>("SELECT id,revision,status FROM AgentPlanRevision WHERE runId=? ORDER BY id",runId);
  if(!rows.length) fail("revision_provenance_missing");
  return hash(rows.map(r=>({id:r.id,revision:Number(r.revision),status:r.status})));
}
function payloadOf(row:CloseIntent):Payload { return {runId:row.runId,jobId:row.jobId,billId:row.billId,authority:row.authority,controlBillId:row.controlBillId,mode:row.mode,actualFen:Number(row.actualFen),reason:row.reason,evidenceDigest:row.evidenceDigest}; }
function validStored(row:CloseIntent):void { if(hash(payloadOf(row))!==row.payloadDigest) fail("close_payload_corrupt"); }
async function getIntent(tx:GrantSql,runId:string):Promise<CloseIntent|undefined> {
  const rows=await tx.query<CloseIntent>("SELECT * FROM RuntimeBillingCloseIntent WHERE runId=?",runId);
  if(rows.length>1) fail("close_binding_ambiguous");
  if(rows[0]) {
    const amount=Number(rows[0].actualFen);
    if(!Number.isSafeInteger(amount) || amount<0) fail("invalid_close_amount");
    rows[0].actualFen=amount;
    validStored(rows[0]);
  }
  return rows[0];
}
/** Caller supplies an existing transaction. First operation takes SQLite's write lock.
 * Evidence must only be produced by a separately reviewed, trusted provenance,
 * cleanup, funding and amount producer. This module deliberately has no writer. */
export async function prepareRuntimeClose(tx:GrantSql,runId:string,financialPermit?:FinancialClosePermit):Promise<CloseIntent> {
  if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",runId)!==1) fail("run_missing");
  // A local prestart fence is not financial no-effect proof. No release until
  // a separately reviewed external-evidence protocol is implemented.
  if(await hasPrestartFence(tx,runId)) {
    const proof=await tx.query<{proofDigest:string;reason:string}>("SELECT proofDigest,reason FROM RuntimeBillingCloseEvidence WHERE runId=?",runId);
    if(proof.length!==1 || proof[0].reason!=="trusted_financial_close_v1") fail("prestart_fence_financial_proof_unavailable");
    const {requireFinancialClosePermit}=await import("./runtime-close-producer");
    await requireFinancialClosePermit(tx,financialPermit,runId,proof[0].proofDigest);
  }
  await ready(tx); await assertGrantSchemaReady(tx);
  const rows=await tx.query<Row>(`SELECT r.id AS runId,j.id AS jobId,b.id AS billId,r.status AS runStatus,r.userId AS runUserId,r.projectId AS runProjectId,r.planId AS runPlanId,
    j.userId AS jobUserId,j.projectId AS jobProjectId,j.planId AS jobPlanId,j.adapter,j.externalId,j.workflowMetaJson,
    b.userId AS billUserId,b.status AS billStatus,b.billingAuthority AS authority,b.controlBillId,b.frozenFen
    FROM AgentRun r JOIN Job j ON j.id=r.billingJobId JOIN TaskBill b ON b.jobId=j.id WHERE r.id=?`,runId);
  if(rows.length!==1) fail("runtime_binding_missing");
  const r=rows[0];
  if(!["completed","failed","cancelled"].includes(r.runStatus) || r.runUserId!==r.jobUserId || r.runUserId!==r.billUserId || r.runProjectId!==r.jobProjectId || r.runPlanId!==r.jobPlanId || r.adapter!=="agent-runtime" || r.externalId!==`agent-runtime:${runId}`) fail("runtime_binding_invalid");
  if(!["local","control"].includes(r.authority) || (r.authority==="control" ? !r.controlBillId : !!r.controlBillId)) fail("funding_authority_unknown");
  let metadata:Record<string,unknown>; try { metadata=JSON.parse(r.workflowMetaJson || "{}"); } catch { return fail("funding_authority_unknown"); }
  if(!metadata || typeof metadata!=="object" || (metadata.billingAuthority != null && metadata.billingAuthority!==r.authority) || (metadata.controlBilled===true && r.authority!=="control")) fail("funding_authority_unknown");
  const active=await tx.query<{revisionId:string}>("SELECT revisionId FROM AgentExecutionGrant WHERE runId=? AND state IN ('claimed','unknown') LIMIT 1",runId);
  if(active.length) fail("execution_active_or_unknown");
  const evidence=await tx.query<Evidence>("SELECT * FROM RuntimeBillingCloseEvidence WHERE runId=?",runId);
  if(evidence.length!==1) fail("close_evidence_missing");
  const e=evidence[0], amount=Number(e.actualFen), frozen=Number(r.frozenFen);
  if(e.reason==="trusted_financial_close_v1") {
    const {requireFinancialClosePermit}=await import("./runtime-close-producer");
    await requireFinancialClosePermit(tx,financialPermit,runId,e.proofDigest);
  }
  if(e.jobId!==r.jobId || e.billId!==r.billId || e.protocol!=="dispatch-grant-v1" || e.terminalStatus!==r.runStatus || e.fundingAuthority!==r.authority || e.fundingControlBillId!==r.controlBillId || !["settle","forfeit"].includes(e.mode) || !Number.isSafeInteger(amount) || amount<0 || !Number.isSafeInteger(frozen) || frozen<0 || amount>frozen || !e.reason || e.reason.length>512 || ![e.revisionSetDigest,e.cleanupDigest,e.amountSourceDigest,e.proofDigest].every(x=>/^[0-9a-f]{64}$/.test(x))) fail("close_evidence_invalid");
  if(e.revisionSetDigest!==await runtimeRevisionSetDigest(tx,runId)) fail("revision_provenance_changed");
  const evidenceDigest=hash({runId:e.runId,jobId:e.jobId,billId:e.billId,protocol:e.protocol,terminalStatus:e.terminalStatus,mode:e.mode,actualFen:amount,reason:e.reason,revisionSetDigest:e.revisionSetDigest,cleanupDigest:e.cleanupDigest,fundingAuthority:e.fundingAuthority,fundingControlBillId:e.fundingControlBillId,amountSourceDigest:e.amountSourceDigest,proofDigest:e.proofDigest});
  const payload:Payload={runId,jobId:r.jobId,billId:r.billId,authority:r.authority as Payload["authority"],controlBillId:r.controlBillId,mode:e.mode,actualFen:amount,reason:e.reason,evidenceDigest};
  const digest=hash(payload), old=await getIntent(tx,runId);
  if(e.reason==="never_started_cancel") {
    if(e.mode!=="settle"||amount!==0||r.authority!=="local"||r.runStatus!=="cancelled")fail("never_started_close_binding_invalid");
    const {validateNeverStartedCloseFunding}=await import("./runtime-never-started-cancel");
    await validateNeverStartedCloseFunding(tx,{runId,jobId:r.jobId,billId:r.billId,userId:r.runUserId,projectId:r.runProjectId,frozenFen:frozen,revisionSetDigest:e.revisionSetDigest,proofDigest:e.proofDigest,cleanupDigest:e.cleanupDigest,amountSourceDigest:e.amountSourceDigest,completed:old?.state==="completed"});
  }
  if(old) { if(old.payloadDigest!==digest) fail("close_payload_mismatch"); return old; }
  if(r.billStatus!=="running") fail("legacy_bill_already_closed");
  await tx.execute("INSERT INTO RuntimeBillingCloseIntent(runId,jobId,billId,authority,controlBillId,mode,actualFen,reason,evidenceDigest,payloadDigest,state) VALUES (?,?,?,?,?,?,?,?,?,?,'prepared')",payload.runId,payload.jobId,payload.billId,payload.authority,payload.controlBillId,payload.mode,payload.actualFen,payload.reason,payload.evidenceDigest,digest);
  return (await getIntent(tx,runId))!;
}
async function advance(tx:GrantSql,expected:CloseIntent,target:"external_unknown"|"completed"):Promise<CloseIntent> {
  if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",expected.runId)!==1) fail("run_missing");
  await ready(tx);
  const old=await getIntent(tx,expected.runId) ?? fail("close_intent_missing");
  if(hash(payloadOf(expected))!==expected.payloadDigest || old.payloadDigest!==expected.payloadDigest) fail("close_payload_mismatch");
  if(old.state==="completed" && target!=="completed") fail("close_state_regression");
  if(old.state!==target) await tx.execute("UPDATE RuntimeBillingCloseIntent SET state=? WHERE runId=?",target,old.runId);
  return (await getIntent(tx,old.runId))!;
}
export function markCloseUnknown(tx:GrantSql,expected:CloseIntent):Promise<CloseIntent> { return advance(tx,expected,"external_unknown"); }
export function completeRuntimeClose(tx:GrantSql,expected:CloseIntent):Promise<CloseIntent> { return advance(tx,expected,"completed"); }
