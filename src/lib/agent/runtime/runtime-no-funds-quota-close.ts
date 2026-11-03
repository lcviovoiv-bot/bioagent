import {createHash,randomUUID} from "node:crypto";
import type {Prisma} from "@prisma/client";
import {closeGrantSql} from "./runtime-billing-close-guard";
import {readFundingOrigin,readFundingDecision,recordFundingDecision} from "./runtime-funding-origin";
import {resolveFundingContext} from "./runtime-funding-context";
import {assertGrantSchemaReady} from "./a1-execution-grant-schema";
import {assertReservationSchemaReady} from "@/lib/organizations/reservation-schema";
export const QUOTA_PROOF_DDL = `CREATE TABLE IF NOT EXISTS RuntimeNoFundsQuotaCloseProof (
 runId TEXT NOT NULL PRIMARY KEY, jobId TEXT NOT NULL, reservationId TEXT NOT NULL, windowId TEXT NOT NULL,
 userId TEXT NOT NULL, organizationId TEXT NOT NULL, windowKey TEXT NOT NULL, timezone TEXT NOT NULL,
 reservedFen BIGINT NOT NULL CHECK(typeof(reservedFen)='integer' AND reservedFen>=0 AND reservedFen<=9007199254740991),
 epochId TEXT NOT NULL, decisionDigest TEXT NOT NULL CHECK(length(decisionDigest)=64),
 proofDigest TEXT NOT NULL CHECK(length(proofDigest)=64)
)`;
export const QUOTA_PROOF_INDEXES = [
  `CREATE UNIQUE INDEX IF NOT EXISTS RuntimeNoFundsQuotaCloseProof_jobId_key ON RuntimeNoFundsQuotaCloseProof(jobId)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS RuntimeNoFundsQuotaCloseProof_reservationId_key ON RuntimeNoFundsQuotaCloseProof(reservationId)`,
] as const;
export const QUOTA_PROOF_TRIGGERS = [
  `CREATE TRIGGER IF NOT EXISTS RuntimeNoFundsQuotaCloseProof_no_delete BEFORE DELETE ON RuntimeNoFundsQuotaCloseProof BEGIN SELECT RAISE(ABORT,'quota_proof_immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS RuntimeNoFundsQuotaCloseProof_no_update BEFORE UPDATE ON RuntimeNoFundsQuotaCloseProof BEGIN SELECT RAISE(ABORT,'quota_proof_immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS RuntimeNoFundsQuotaCloseProof_no_replace BEFORE INSERT ON RuntimeNoFundsQuotaCloseProof WHEN EXISTS(SELECT 1 FROM RuntimeNoFundsQuotaCloseProof WHERE runId=NEW.runId OR jobId=NEW.jobId OR reservationId=NEW.reservationId) BEGIN SELECT RAISE(ABORT,'quota_proof_immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS RuntimeQuotaReservation_no_delete BEFORE DELETE ON OrganizationUsageReservation WHEN EXISTS(SELECT 1 FROM RuntimeFundingOrigin WHERE jobId=OLD.jobId) OR EXISTS(SELECT 1 FROM RuntimeNoFundsQuotaCloseProof WHERE reservationId=OLD.id OR jobId=OLD.jobId) BEGIN SELECT RAISE(ABORT,'runtime_quota_reservation_immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS RuntimeQuotaReservation_no_recreate BEFORE INSERT ON OrganizationUsageReservation WHEN EXISTS(SELECT 1 FROM RuntimeNoFundsQuotaCloseProof WHERE reservationId=NEW.id OR jobId=NEW.jobId) BEGIN SELECT RAISE(ABORT,'runtime_quota_reservation_immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS RuntimeQuotaWindow_no_delete BEFORE DELETE ON OrganizationUsageWindow WHEN EXISTS(SELECT 1 FROM OrganizationUsageReservation r JOIN RuntimeFundingOrigin o ON o.jobId=r.jobId WHERE r.organizationId=OLD.organizationId AND r.windowKey=OLD.windowKey) OR EXISTS(SELECT 1 FROM RuntimeNoFundsQuotaCloseProof WHERE windowId=OLD.id OR (organizationId=OLD.organizationId AND windowKey=OLD.windowKey)) BEGIN SELECT RAISE(ABORT,'runtime_quota_window_immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS RuntimeQuotaWindow_no_replace BEFORE INSERT ON OrganizationUsageWindow WHEN EXISTS(SELECT 1 FROM OrganizationUsageReservation r JOIN RuntimeFundingOrigin o ON o.jobId=r.jobId WHERE r.organizationId=NEW.organizationId AND r.windowKey=NEW.windowKey) OR EXISTS(SELECT 1 FROM RuntimeNoFundsQuotaCloseProof WHERE windowId=NEW.id OR (organizationId=NEW.organizationId AND windowKey=NEW.windowKey)) BEGIN SELECT RAISE(ABORT,'runtime_quota_window_immutable'); END`,
  `CREATE TRIGGER IF NOT EXISTS RuntimeQuotaWindow_identity BEFORE UPDATE ON OrganizationUsageWindow WHEN (NEW.id IS NOT OLD.id OR NEW.organizationId IS NOT OLD.organizationId OR NEW.windowKey IS NOT OLD.windowKey OR NEW.timezone IS NOT OLD.timezone) AND (EXISTS(SELECT 1 FROM OrganizationUsageReservation r JOIN RuntimeFundingOrigin o ON o.jobId=r.jobId WHERE r.organizationId=OLD.organizationId AND r.windowKey=OLD.windowKey) OR EXISTS(SELECT 1 FROM RuntimeNoFundsQuotaCloseProof WHERE windowId=OLD.id OR (organizationId=OLD.organizationId AND windowKey=OLD.windowKey))) BEGIN SELECT RAISE(ABORT,'runtime_quota_window_immutable'); END`,
] as const;
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const normalize=(s:string)=>s.replace(/\bIF\s+NOT\s+EXISTS\b/i,"").replace(/\s+/g," ").trim().replace(/;$/,"");
async function quotaReady(tx:Prisma.TransactionClient):Promise<void>{
 const sql=closeGrantSql(tx);const objects:[string,string,string][]=[["table","RuntimeNoFundsQuotaCloseProof",QUOTA_PROOF_DDL],...QUOTA_PROOF_INDEXES.map(x=>["index",x.split(" ")[6],x] as [string,string,string]),...QUOTA_PROOF_TRIGGERS.map(x=>["trigger",x.split(" ")[5],x] as [string,string,string])];
 for(const [type,name,ddl] of objects){const rows=await sql.query<{sql:string}>("SELECT sql FROM sqlite_master WHERE type=? AND name=?",type,name);if(rows.length!==1||!rows[0].sql||normalize(rows[0].sql)!==normalize(ddl))throw Error("quota_close_schema_not_ready");}
 await assertReservationSchemaReady(tx);
}
type Proof={runId:string;jobId:string;reservationId:string;windowId:string;userId:string;organizationId:string;windowKey:string;timezone:string;reservedFen:number|bigint;epochId:string;decisionDigest:string;proofDigest:string};
function proofPayload(p:Omit<Proof,"proofDigest">):string{return JSON.stringify({schema:1,runId:p.runId,jobId:p.jobId,reservationId:p.reservationId,windowId:p.windowId,userId:p.userId,organizationId:p.organizationId,windowKey:p.windowKey,timezone:p.timezone,reservedFen:Number(p.reservedFen),epochId:p.epochId,decisionDigest:p.decisionDigest});}
/** Caller owns this transaction; every success, including replay, holds the writer lock. */
export async function closeNoFundsQuota(tx:Prisma.TransactionClient,runId:string,userId:string,now:number):Promise<{replayed:boolean}>{
 if(!Number.isSafeInteger(now)||now<0)throw Error("quota_close_invalid_clock");
 if(await tx.$executeRawUnsafe("UPDATE AgentRun SET id=id WHERE id=? AND userId=?",runId,userId)!==1)throw Error("quota_close_run_missing");
 await quotaReady(tx);const sql=closeGrantSql(tx);await assertGrantSchemaReady(sql);
 const run=await tx.agentRun.findFirst({where:{id:runId,userId},select:{id:true,userId:true,projectId:true,status:true,billingJobId:true,startedAt:true,cancelRequestedAt:true,workerLeaseToken:true,workerLeaseUntil:true,attempt:true,billingSettledAt:true}});
 if(!run || !run.billingJobId)throw Error("quota_close_binding_invalid");
 const context=await resolveFundingContext({runId,userId:run.userId,projectId:run.projectId}, sql.query);const origin=await readFundingOrigin(sql,runId,context.options);
 if(origin.epochId!==context.epochId || origin.jobId!==run.billingJobId || origin.userId!==userId || origin.projectId!==run.projectId)throw Error("quota_close_binding_invalid");
 const job=await tx.job.findUnique({where:{id:origin.jobId},select:{id:true,userId:true,projectId:true,status:true,startedAt:true,endedAt:true}});
 if(!job || job.userId!==userId || job.projectId!==run.projectId)throw Error("quota_close_binding_invalid");
 const reservation=await tx.organizationUsageReservation.findUnique({where:{jobId:origin.jobId}});
 if(!reservation || reservation.userId!==userId)throw Error("quota_close_reservation_missing");
 const window=await tx.organizationUsageWindow.findUnique({where:{organizationId_windowKey:{organizationId:reservation.organizationId,windowKey:reservation.windowKey}}});
 if(!window || window.timezone!==reservation.timezone)throw Error("quota_close_window_invalid");
 const proofs=await sql.query<Proof>("SELECT * FROM RuntimeNoFundsQuotaCloseProof WHERE runId=?",runId);
 const decision=await readFundingDecision(sql,runId,context.options);
 if(proofs.length) {
  if(proofs.length!==1 || !decision || decision.kind!=="no_funds_close" || run.status!=="cancelled" || run.billingSettledAt===null || job.status!=="cancelled" || job.endedAt===null)throw Error("quota_close_replay_invalid");
  const p=proofs[0],amount=Number(p.reservedFen);
  if(!Number.isSafeInteger(amount)||amount<0||p.jobId!==origin.jobId||p.userId!==userId||p.epochId!==origin.epochId||p.decisionDigest!==decision.payloadDigest||p.reservationId!==reservation.id||p.windowId!==window.id||p.organizationId!==reservation.organizationId||p.windowKey!==reservation.windowKey||p.timezone!==reservation.timezone||amount!==reservation.reservedFen||reservation.status!=="closed"||reservation.consumedFen!==0||hash(proofPayload(p))!==p.proofDigest)throw Error("quota_close_replay_invalid");
  const cancelled=await tx.agentRunEvent.count({where:{runId,type:"cancelled"}});if(cancelled!==1)throw Error("quota_close_replay_invalid");
  return {replayed:true};
 }
 if(decision)throw Error("quota_close_decision_exists_without_proof");
 if(!["queued","approving","cancelling"].includes(run.status)||run.billingSettledAt!==null||job.status!=="queued"||job.startedAt!==null||job.endedAt!==null||run.startedAt!==null||run.workerLeaseToken!==null||run.workerLeaseUntil!==null||run.attempt!==0)throw Error("quota_close_run_ineligible");
 if(reservation.status!=="reserved"||reservation.consumedFen!==0||!Number.isSafeInteger(reservation.reservedFen)||reservation.reservedFen<0||!Number.isSafeInteger(window.reservedFen)||window.reservedFen<reservation.reservedFen||!Number.isSafeInteger(window.activeCount)||window.activeCount<1)throw Error("quota_close_reservation_invalid");
 if((await sql.query("SELECT runId FROM AgentExecutionGrant WHERE runId=? LIMIT 1",runId)).length || (await sql.query("SELECT runId FROM AgentToolInvocation WHERE runId=? LIMIT 1",runId)).length || (await sql.query("SELECT runId FROM AgentModelRegistrationReceipt WHERE runId=? LIMIT 1",runId)).length)throw Error("quota_close_execution_evidence");
 const events=await sql.query<{type:string}>("SELECT type FROM AgentRunEvent WHERE runId=?",runId);
 if(events.some(e=>!["plan_review","approval_evidence","plan_approved","queued","cancel_requested"].includes(e.type)))throw Error("quota_close_execution_evidence");
 const touched=await tx.agentRun.updateMany({where:{id:runId,userId,status:run.status,startedAt:null,workerLeaseToken:null,workerLeaseUntil:null,attempt:0,cancelRequestedAt:run.cancelRequestedAt},data:{cancelRequestedAt:run.cancelRequestedAt??new Date(now)}});
 if(touched.count!==1)throw Error("quota_close_run_race");
 const noFunds=await recordFundingDecision(sql,runId,{kind:"no_funds_close",billId:null,freezeLedgerId:null,amountFen:0},context.options);
 const changed=await tx.organizationUsageReservation.updateMany({where:{id:reservation.id,jobId:origin.jobId,status:"reserved",consumedFen:0},data:{status:"closed",consumedFen:0,closedAt:new Date(now)}});if(changed.count!==1)throw Error("quota_close_reservation_race");
 const windowChanged=await tx.organizationUsageWindow.updateMany({where:{id:window.id,version:window.version,reservedFen:{gte:reservation.reservedFen},activeCount:{gte:1}},data:{reservedFen:{decrement:reservation.reservedFen},activeCount:{decrement:1},version:{increment:1}}});if(windowChanged.count!==1)throw Error("quota_close_window_race");
 const p={runId,jobId:origin.jobId,reservationId:reservation.id,windowId:window.id,userId,organizationId:reservation.organizationId,windowKey:reservation.windowKey,timezone:reservation.timezone,reservedFen:reservation.reservedFen,epochId:origin.epochId,decisionDigest:noFunds.payloadDigest};
 await sql.execute("INSERT INTO RuntimeNoFundsQuotaCloseProof VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",p.runId,p.jobId,p.reservationId,p.windowId,p.userId,p.organizationId,p.windowKey,p.timezone,p.reservedFen,p.epochId,p.decisionDigest,hash(proofPayload(p)));
 const jobEnded=await tx.job.updateMany({where:{id:origin.jobId,userId,projectId:run.projectId,status:"queued",startedAt:null,endedAt:null},data:{status:"cancelled",endedAt:new Date(now)}});if(jobEnded.count!==1)throw Error("quota_close_job_race");
 const ended=await tx.agentRun.updateMany({where:{id:runId,userId,status:run.status,startedAt:null,workerLeaseToken:null,workerLeaseUntil:null,attempt:0,billingSettledAt:null},data:{status:"cancelled",endedAt:new Date(now),billingSettledAt:new Date(now)}});if(ended.count!==1)throw Error("quota_close_run_race");
 const last=await tx.agentRunEvent.findFirst({where:{runId},orderBy:{seq:"desc"},select:{seq:true}});
 await tx.agentRunEvent.create({data:{id:randomUUID(),runId,seq:(last?.seq??0)+1,type:"cancelled",payloadJson:JSON.stringify({reason:"no_funds_quota_closed",decisionDigest:noFunds.payloadDigest})}});
 return {replayed:false};
}
