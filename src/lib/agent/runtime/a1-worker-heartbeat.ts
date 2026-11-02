import { assertRunNotClosing } from "./a1-closing-seal-schema";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { closeGrantSql } from "./runtime-billing-close-guard";
import { assertRuntimeGrantFunded } from "./a1-grant-authority";

/** A late heartbeat may never resurrect an expired Node lease or its execution grants. */
export async function renewA1WorkerLease(runId:string, token:string, clock:()=>number=Date.now):Promise<boolean> {
 if(!token)return false;
 return prisma.$transaction(async tx=>{
  if(await tx.$executeRawUnsafe("UPDATE AgentRun SET id=id WHERE id=? AND workerLeaseToken=?",runId,token)!==1)return false;
  const run=await tx.agentRun.findUnique({where:{id:runId},select:{status:true,cancelRequestedAt:true,workerLeaseUntil:true}});
  const revoke=async()=>{
   const leaseHash=createHash("sha256").update(token).digest("hex");
   await tx.$executeRawUnsafe("UPDATE AgentExecutionGrant SET state='unknown',cancelPending=1 WHERE runId=? AND nodeLeaseHash=? AND state='claimed'",runId,leaseHash);
   await tx.$executeRawUnsafe("UPDATE AgentExecutionGrant SET state='terminal',cancelPending=1,terminalReason='node_lease_unavailable' WHERE runId=? AND nodeLeaseHash=? AND state='issued'",runId,leaseHash);
   return false;
  };
  const now=clock();
  if(!Number.isSafeInteger(now)||now<0||!run||run.status!=="running"||run.cancelRequestedAt||!run.workerLeaseUntil||run.workerLeaseUntil.getTime()<=now)return revoke();
  try{await assertRunNotClosing(closeGrantSql(tx),runId);await assertRuntimeGrantFunded(closeGrantSql(tx),runId);}catch{return revoke();}
  const freshNow=clock();
  if(!Number.isSafeInteger(freshNow)||freshNow<now||freshNow>8_640_000_000_000_000-60_000||run.workerLeaseUntil.getTime()<=freshNow)return revoke();
  const changed=await tx.agentRun.updateMany({where:{id:runId,workerLeaseToken:token,status:"running",cancelRequestedAt:null,workerLeaseUntil:{gt:new Date(freshNow)}},data:{workerLeaseUntil:new Date(freshNow+60_000)}});
  return changed.count===1;
 });
}
