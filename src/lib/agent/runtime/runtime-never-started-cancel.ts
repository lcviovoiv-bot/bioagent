import {createHash} from "node:crypto";
import type {GrantSql} from "./a1-execution-grant-store";
import {assertGrantSchemaReady} from "./a1-execution-grant-schema";
import {assertProvenanceSchemaReady} from "./runtime-execution-provenance";
import {assertNoRuntimeCloseIntent,prepareRuntimeClose,runtimeRevisionSetDigest,type CloseIntent} from "./runtime-billing-close-intent";
import {readFundingOrigin,readFundingDecision,readCompletedNeverStartedFundingDecision,fundingEpochDigest,type FundingEpochClaim} from "./runtime-funding-origin";
import {resolveFundingContext} from "./runtime-funding-context";
export const NEVER_STARTED_PROOF_DDL = `CREATE TABLE IF NOT EXISTS RuntimeNeverStartedCancelProof (
 runId TEXT NOT NULL PRIMARY KEY, jobId TEXT NOT NULL, billId TEXT NOT NULL,
 userId TEXT NOT NULL, projectId TEXT NOT NULL, freezeLedgerId TEXT NOT NULL,
 proofJson TEXT NOT NULL, proofDigest TEXT NOT NULL CHECK(length(proofDigest)=64)
)`;
export const NEVER_STARTED_PROOF_TRIGGERS = [
  `CREATE TRIGGER IF NOT EXISTS RuntimeNeverStartedCancelProof_no_delete BEFORE DELETE ON RuntimeNeverStartedCancelProof BEGIN SELECT RAISE(ABORT,'never_started_proof_no_delete'); END`,
  `CREATE TRIGGER IF NOT EXISTS RuntimeNeverStartedCancelProof_no_update BEFORE UPDATE ON RuntimeNeverStartedCancelProof BEGIN SELECT RAISE(ABORT,'never_started_proof_immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS RuntimeNeverStartedCancelProof_no_replace BEFORE INSERT ON RuntimeNeverStartedCancelProof WHEN EXISTS (SELECT 1 FROM RuntimeNeverStartedCancelProof WHERE runId=NEW.runId OR jobId=NEW.jobId OR billId=NEW.billId) BEGIN SELECT RAISE(ABORT,'never_started_proof_no_replace'); END`,
] as const;
export const NEVER_STARTED_PROOF_INDEXES = [
  `CREATE UNIQUE INDEX IF NOT EXISTS RuntimeNeverStartedCancelProof_jobId_key ON RuntimeNeverStartedCancelProof(jobId)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS RuntimeNeverStartedCancelProof_billId_key ON RuntimeNeverStartedCancelProof(billId)`,
] as const;
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const normalize=(s:string)=>s.replace(/\bIF\s+NOT\s+EXISTS\b/i,"").replace(/\s+/g," ").trim().replace(/;$/,"");
async function proofReady(tx:GrantSql):Promise<void>{
 const objects:[string,string,string][]=[["table","RuntimeNeverStartedCancelProof",NEVER_STARTED_PROOF_DDL],...NEVER_STARTED_PROOF_TRIGGERS.map(x=>["trigger",x.split(" ")[5],x] as [string,string,string]),...NEVER_STARTED_PROOF_INDEXES.map(x=>["index",x.split(" ")[6],x] as [string,string,string])];
 for(const [kind,name,ddl] of objects){const rows=await tx.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",kind,name);if(rows.length!==1 || !rows[0].sql || normalize(rows[0].sql)!==normalize(ddl))throw Error("never_started_schema_not_ready");}
}
type Binding={runId:string;userId:string;projectId:string;runPlanId:string|null;jobId:string;jobPlanId:string|null;billId:string;frozenFen:number|bigint;walletFrozen:number|bigint;workflowMetaJson:string;cancelRequestedAtMs:number|bigint|null};
/** Re-authorize every uncompleted wallet consumption, not just proof creation. */
export async function validateNeverStartedCloseFunding(tx:GrantSql,input:{runId:string;jobId:string;billId:string;userId:string;projectId:string;frozenFen:number;revisionSetDigest:string;proofDigest:string;cleanupDigest:string;amountSourceDigest:string;completed:boolean}):Promise<void>{
 await proofReady(tx);
 const rows=await tx.query<{runId:string;jobId:string;billId:string;userId:string;projectId:string;freezeLedgerId:string;proofJson:string;proofDigest:string}>("SELECT * FROM RuntimeNeverStartedCancelProof WHERE runId=?",input.runId);
 if(rows.length!==1)throw Error("never_started_close_proof_missing");
 const row=rows[0];let proof:Record<string,unknown>;
 try{proof=JSON.parse(row.proofJson);}catch{throw Error("never_started_close_proof_invalid");}
 if(!proof||typeof proof!=="object"||Array.isArray(proof)||proof.schema!==2||hash(row.proofJson)!==row.proofDigest||row.proofDigest!==input.proofDigest||row.proofDigest!==input.cleanupDigest)throw Error("never_started_close_proof_invalid");
 for(const key of ["runId","jobId","billId","userId","projectId"] as const){if(row[key]!==input[key]||proof[key]!==input[key])throw Error("never_started_close_proof_invalid");}
 if(proof.kind!=="queued_cancel_before_any_claim"||proof.cleanup!=="not_required_no_execution_started"||proof.newStatus!=="cancelled"||proof.previousStatus!=="queued"||proof.startedAt!==null||proof.workerLeaseToken!==null||proof.workerLeaseUntil!==null||proof.attempt!==0||proof.markerProtocol!=="dispatch-provenance-v1"||proof.markerState!=="pristine"||proof.revisionSetDigest!==input.revisionSetDigest||proof.frozenFen!==input.frozenFen||proof.freezeLedgerId!==row.freezeLedgerId)throw Error("never_started_close_proof_invalid");
 let decision;
 if(input.completed){decision=await readCompletedNeverStartedFundingDecision(tx,input.runId);}
 else{
  if(process.env.NODE_ENV!=="test"||process.env.BIOGENIUS_TEST_MODE!=="1")throw Error("never_started_funding_isolation_unproven");
  const context=await resolveFundingContext({runId:input.runId,userId:input.userId,projectId:input.projectId}, tx.query);
  decision=await readFundingDecision(tx,input.runId,context.options);
  if(!decision||decision.epochId!==context.epochId)throw Error("never_started_funding_binding_invalid");
 }
 if(decision.kind!=="local_freeze"||decision.billId!==input.billId||decision.freezeLedgerId!==row.freezeLedgerId||decision.amountFen!==input.frozenFen||decision.payloadDigest!==proof.fundingDecisionPayloadDigest||decision.requestDigest!==proof.fundingRequestDigest)throw Error("never_started_funding_binding_invalid");
 const origin=proof.fundingOrigin;
 if(!origin||typeof origin!=="object"||Array.isArray(origin))throw Error("never_started_close_proof_invalid");
 for(const key of ["runId","jobId","userId","projectId","epochId","protocol","authority"] as const){if((origin as Record<string,unknown>)[key]!==decision[key])throw Error("never_started_funding_binding_invalid");}
 const epochs=await tx.query<FundingEpochClaim>("SELECT epochId,protocol,authority,scopeJson,evidenceJson,evidenceDigest FROM RuntimeFundingEpoch WHERE epochId=?",decision.epochId);
 if(epochs.length!==1||fundingEpochDigest(epochs[0])!==epochs[0].evidenceDigest||epochs[0].evidenceDigest!==proof.fundingEpochEvidenceDigest)throw Error("never_started_funding_binding_invalid");
 if(input.amountSourceDigest!==hash(JSON.stringify({kind:"never_started_zero_charge",billId:input.billId,freezeLedgerId:row.freezeLedgerId})))throw Error("never_started_close_proof_invalid");
}
/** Caller owns transaction. Never call on a pre-existing cancelled row.
 * A successful return only prepares a local zero-charge close; no payment is made. */
export async function prepareNeverStartedCancellation(tx:GrantSql,runId:string,userId:string,now:number):Promise<CloseIntent>{
 // No production activation until immutable funding origin / legacy control
 // isolation is verified. Current database rows cannot prove no remote request
 // remains in flight. Only explicitly opted-in isolated test fixtures may run.
 if(process.env.NODE_ENV!=="test" || process.env.BIOGENIUS_TEST_MODE!=="1") {
   throw Error("never_started_funding_isolation_unproven");
 }
 if(!Number.isSafeInteger(now)||now<0)throw Error("never_started_invalid_clock");
 if(await tx.execute("UPDATE AgentRun SET id=id WHERE id=? AND userId=?",runId,userId)!==1)throw Error("never_started_run_missing");
 await assertProvenanceSchemaReady(tx);await assertGrantSchemaReady(tx);await proofReady(tx);
 const rows=await tx.query<Binding>(`SELECT r.id AS runId,r.userId,r.projectId,r.planId AS runPlanId,j.id AS jobId,j.planId AS jobPlanId,b.id AS billId,b.frozenFen,w.frozenFen AS walletFrozen,j.workflowMetaJson,CAST(r.cancelRequestedAt AS INTEGER) AS cancelRequestedAtMs
 FROM AgentRun r JOIN RuntimeExecutionProvenance p ON p.runId=r.id JOIN Job j ON j.id=r.billingJobId JOIN TaskBill b ON b.jobId=j.id JOIN UserWallet w ON w.userId=r.userId
 WHERE r.id=? AND r.userId=? AND r.status='queued' AND r.startedAt IS NULL AND r.workerLeaseToken IS NULL AND r.workerLeaseUntil IS NULL AND (r.cancelRequestedAt IS NULL OR typeof(r.cancelRequestedAt)='integer') AND r.attempt=0
 AND p.userId=r.userId AND p.projectId=r.projectId AND p.protocol='dispatch-provenance-v1' AND p.state='pristine'
 AND j.userId=r.userId AND j.projectId=r.projectId AND j.adapter='agent-runtime' AND j.externalId=('agent-runtime:'||r.id)
 AND b.userId=r.userId AND b.status='running' AND b.billingAuthority='local' AND b.controlBillId=''`,runId,userId);
 if(rows.length!==1)throw Error("never_started_ineligible");const r=rows[0];
 // The old isolated-fixture flag is not funding authority. Even tests must
 // resolve a server-owned epoch and verify the immutable creation/freeze chain.
 const context=await resolveFundingContext({runId,userId,projectId:r.projectId}, tx.query);
 const origin=await readFundingOrigin(tx,runId,context.options);
 const decision=await readFundingDecision(tx,runId,context.options);
 if(origin.epochId!==context.epochId || origin.runId!==runId || origin.jobId!==r.jobId || origin.userId!==userId || origin.projectId!==r.projectId || origin.authority!=="local" ||
    !decision || decision.kind!=="local_freeze" || decision.runId!==runId || decision.jobId!==r.jobId || decision.userId!==userId || decision.projectId!==r.projectId || decision.epochId!==origin.epochId || decision.billId!==r.billId || decision.amountFen!==Number(r.frozenFen))throw Error("never_started_funding_binding_invalid");
 const epochs=await tx.query<{evidenceDigest:string}>("SELECT evidenceDigest FROM RuntimeFundingEpoch WHERE epochId=? AND state='active'",origin.epochId);
 if(epochs.length!==1)throw Error("never_started_funding_binding_invalid");
 if(r.runPlanId!==r.jobPlanId)throw Error("never_started_binding_invalid");
 const previousCancel=r.cancelRequestedAtMs===null ? null : Number(r.cancelRequestedAtMs);
 if(previousCancel!==null && (!Number.isSafeInteger(previousCancel) || previousCancel<0))throw Error("never_started_invalid_cancellation_time");
 const owners=await tx.query<{id:string}>("SELECT id FROM AgentRun WHERE billingJobId=?",r.jobId);if(owners.length!==1 || owners[0].id!==runId)throw Error("never_started_binding_invalid");
 await assertNoRuntimeCloseIntent(tx,{runId,jobId:r.jobId,billId:r.billId});
 if((await tx.query("SELECT id FROM TaskBill WHERE userId=? AND status NOT IN ('running','settled','forfeit') LIMIT 1",userId)).length)throw Error("never_started_funding_unknown");
 // Another incomplete funding operation can represent a remote freeze with no mirror.
 if((await tx.query("SELECT id FROM AgentRun WHERE userId=? AND id<>? AND status IN ('approving','funding_unknown') LIMIT 1",userId,runId)).length)throw Error("never_started_funding_unknown");
 const orphanJobs=await tx.query<{workflowMetaJson:string|null}>(`SELECT j.workflowMetaJson FROM Job j LEFT JOIN TaskBill b ON b.jobId=j.id WHERE j.userId=? AND j.adapter='agent-runtime' AND b.id IS NULL`,userId);
 for(const job of orphanJobs){let meta:Record<string,unknown>;try{meta=JSON.parse(job.workflowMetaJson??"null");}catch{throw Error("never_started_funding_unknown");}if(!meta || typeof meta!=="object" || Array.isArray(meta) || meta.billingAuthority!=="local" || meta.controlBilled===true || !!meta.controlBillId)throw Error("never_started_funding_unknown");}
 const funds=await tx.query<{id:string;frozenFen:number|bigint;billingAuthority:string;controlBillId:string;workflowMetaJson:string|null}>(`SELECT b.id,b.frozenFen,b.billingAuthority,b.controlBillId,j.workflowMetaJson FROM TaskBill b LEFT JOIN Job j ON j.id=b.jobId WHERE b.userId=? AND b.status='running'`,userId);
 let total=0;for(const f of funds){const n=Number(f.frozenFen);let meta:Record<string,unknown>;try{meta=JSON.parse(f.workflowMetaJson??"null");}catch{throw Error("never_started_funding_unknown");}
  if(!meta || typeof meta!=="object" || Array.isArray(meta) || meta.billingAuthority!=="local" || meta.controlBilled===true || !!meta.controlBillId || f.billingAuthority!=="local" || f.controlBillId!=="" || !Number.isSafeInteger(n) || n<=0 || !Number.isSafeInteger(total+n))throw Error("never_started_funding_unknown");total+=n;}
 const frozen=Number(r.frozenFen),wallet=Number(r.walletFrozen);if(!Number.isSafeInteger(frozen)||frozen<=0||!Number.isSafeInteger(wallet)||wallet!==total)throw Error("never_started_wallet_mismatch");
 const ledger=await tx.query<{id:string;kind:string;amountFen:number|bigint;userId:string}>("SELECT id,kind,amountFen,userId FROM WalletLedger WHERE billId=?",r.billId);
 if(ledger.length!==1 || ledger[0].kind!=="freeze" || ledger[0].userId!==userId || Number(ledger[0].amountFen)!==frozen)throw Error("never_started_freeze_unproven");
 if(decision.freezeLedgerId!==ledger[0].id)throw Error("never_started_funding_binding_invalid");
 if((await tx.query("SELECT runId FROM AgentExecutionGrant WHERE runId=? LIMIT 1",runId)).length)throw Error("never_started_execution_evidence");
 if((await tx.query("SELECT runId FROM AgentToolInvocation WHERE runId=? LIMIT 1",runId)).length)throw Error("never_started_execution_evidence");
 if((await tx.query("SELECT runId FROM AgentModelRegistrationReceipt WHERE runId=? LIMIT 1",runId)).length)throw Error("never_started_execution_evidence");
 const events=await tx.query<{type:string}>("SELECT type FROM AgentRunEvent WHERE runId=?",runId);
 if(events.some(e=>!["plan_review","approval_evidence","plan_approved","queued"].includes(e.type)))throw Error("never_started_execution_evidence");
 const revisionSetDigest=await runtimeRevisionSetDigest(tx,runId);
 const changed=await tx.execute("UPDATE AgentRun SET status='cancelled',cancelRequestedAt=COALESCE(cancelRequestedAt,?),endedAt=? WHERE id=? AND userId=? AND status='queued' AND startedAt IS NULL AND workerLeaseToken IS NULL AND workerLeaseUntil IS NULL AND cancelRequestedAt IS ? AND attempt=0",now,now,runId,userId,previousCancel);
 if(changed!==1)throw Error("never_started_race");
 const proofJson=JSON.stringify({schema:2,kind:"queued_cancel_before_any_claim",cleanup:"not_required_no_execution_started",previousStatus:"queued",newStatus:"cancelled",startedAt:null,workerLeaseToken:null,workerLeaseUntil:null,attempt:0,cancelRequestedAt:previousCancel ?? now,cancelledAt:now,markerProtocol:"dispatch-provenance-v1",markerState:"pristine",runId,userId,projectId:r.projectId,jobId:r.jobId,billId:r.billId,freezeLedgerId:ledger[0].id,frozenFen:frozen,walletFrozen:wallet,revisionSetDigest,fundingOrigin:origin,fundingEpochEvidenceDigest:epochs[0].evidenceDigest,fundingDecisionPayloadDigest:decision.payloadDigest,fundingRequestDigest:decision.requestDigest});
 const proofDigest=hash(proofJson);
 await tx.execute("INSERT INTO RuntimeNeverStartedCancelProof VALUES (?,?,?,?,?,?,?,?)",runId,r.jobId,r.billId,userId,r.projectId,ledger[0].id,proofJson,proofDigest);
 // cleanupDigest references the causal no-execution proof, not a cleanup claim.
 const amountSourceDigest=hash(JSON.stringify({kind:"never_started_zero_charge",billId:r.billId,freezeLedgerId:ledger[0].id}));
 await tx.execute("INSERT INTO RuntimeBillingCloseEvidence VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",runId,r.jobId,r.billId,"dispatch-grant-v1","cancelled","settle",0,"never_started_cancel",revisionSetDigest,proofDigest,"local","",amountSourceDigest,proofDigest);
 return prepareRuntimeClose(tx,runId);
}
