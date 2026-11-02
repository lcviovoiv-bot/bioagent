import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
const dir=mkdtempSync(join(tmpdir(),"runtime-watchdog-")),path=join(dir,"test.db");
process.env.DATABASE_URL=`file:${path.replaceAll("\\","/")}`;
let db: PrismaClient;
let tick: typeof import("../src/lib/billing/watchdog").tickWatchdog;
let adapter: typeof import("../src/lib/hpc/agent-runtime").agentRuntimeAdapter;
before(async()=>{
 const { DatabaseSync }=await import("node:sqlite"); const initial=new DatabaseSync(path); initial.close();
 execFileSync(process.execPath,[resolve("node_modules/prisma/build/index.js"),"db","push","--skip-generate"],{env:process.env,stdio:"pipe"});
 db=(await import("../src/lib/db")).prisma;
 await db.$executeRawUnsafe("DROP TABLE AgentExecutionGrant");
 await db.$executeRawUnsafe(readFileSync(resolve("prisma/sql/20261102_a1_execution_grant.sql"),"utf8"));
 tick=(await import("../src/lib/billing/watchdog")).tickWatchdog;
 adapter=(await import("../src/lib/hpc/agent-runtime")).agentRuntimeAdapter;
});
after(async()=>{if(db) await db.$disconnect();rmSync(dir,{recursive:true,force:true});});
let seq=0;
async function seed(authority:"local"|"control", terminal=false) {
 const id=`watch-${++seq}`;
 await db.user.create({data:{id,nickname:id,orgName:"test",phone:`1390000${String(seq).padStart(4,"0")}`,wallet:{create:{availableFen:500,frozenFen:100}}}});
 await db.project.create({data:{id:`p-${id}`,userId:id,name:"p"}});
 const jobId=`ar-${id}`,runId=`run-${id}`;
 await db.job.create({data:{id:jobId,userId:id,projectId:`p-${id}`,pipelineId:"test",adapter:"agent-runtime",externalId:`agent-runtime:${runId}`,status:terminal?"failed":"running",cpus:1,memMb:1,timeSec:1,forceAccruedFen:101,bill:{create:{userId:id,estimateFen:100,frozenFen:100,billingAuthority:authority}}}});
 await db.agentRun.create({data:{id:runId,userId:id,projectId:`p-${id}`,status:"running",engineVersion:"test",idempotencyKey:id,inputHash:"a",billingJobId:jobId,approvedPlanRevisionId:"new"}});
 await db.$executeRawUnsafe("INSERT INTO AgentExecutionGrant(runId,revisionId,userId,projectId,approvedContentDigest,manifestJson,dispatchId,nodeLeaseHash,state,executionId,instance,startNonce,epoch,leaseUntil) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",runId,"old",id,`p-${id}`,"d","m","dispatch","hash","claimed","e","i","n",1,1000);
 return {id,jobId,runId};
}
test("watchdog retains local/control freezes for cancel intent even when adapter would succeed or fail",async()=>{
 for(const authority of ["local","control"] as const) for(const fails of [false,true]) {
  const f=await seed(authority);let calls=0;const orig=adapter.cancel;
  adapter.cancel=async()=>{calls++;if(fails) throw Error("failed");};
  try {
   const result=await tick(f.jobId);assert.equal(result?.[0].action,"runtime_pending");assert.equal(calls,0);
   const job=await db.job.findUniqueOrThrow({where:{id:f.jobId},include:{bill:true}}),wallet=await db.userWallet.findUniqueOrThrow({where:{userId:f.id}}),run=await db.agentRun.findUniqueOrThrow({where:{id:f.runId}});
   assert.equal(job.status,"running");assert.equal(job.endedAt,null);assert.equal(job.bill?.status,"running");assert.equal(job.bill?.frozenFen,100);assert.equal(wallet.availableFen,500);assert.equal(wallet.frozenFen,100);assert.equal(run.status,"cancelling");assert.ok(run.cancelRequestedAt);
   const rows=await db.$queryRawUnsafe<{state:string;cancelPending:bigint}[]>("SELECT state,cancelPending FROM AgentExecutionGrant WHERE runId=?",f.runId);assert.equal(rows[0].state,"claimed");assert.equal(Number(rows[0].cancelPending),1);
  } finally {adapter.cancel=orig;}
 }
});
test("ordinary local jobs retain their existing forfeit behavior",async()=>{
 const f=await seed("local");
 await db.$executeRawUnsafe("DELETE FROM AgentExecutionGrant WHERE runId=?",f.runId);
 await db.agentRun.delete({where:{id:f.runId}});
 await db.job.update({where:{id:f.jobId},data:{adapter:"mock",externalId:""}});
 const result=await tick(f.jobId); assert.equal(result?.[0].action,"paused_forfeit");
 const job=await db.job.findUniqueOrThrow({where:{id:f.jobId},include:{bill:true}});
 assert.equal(job.status,"paused_forfeit"); assert.equal(job.bill?.status,"forfeit");
 assert.equal((await db.userWallet.findUniqueOrThrow({where:{userId:f.id}})).frozenFen,0);
});
test("global confirmation recovery retains runtime siblings and still recovers ordinary plans",async()=>{
 for (const runtime of [true,false]) {
  const f=await seed("local",true), planId=`plan-${f.id}`;
  await db.analysisPlan.create({data:{id:planId,userId:f.id,projectId:`p-${f.id}`,pipelineId:"test",status:"confirming",updatedAt:new Date(0)}});
  await db.job.update({where:{id:f.jobId},data:{planId}});
  await db.agentRun.update({where:{id:f.runId},data:{planId}});
  if (!runtime) {
   await db.$executeRawUnsafe("DELETE FROM AgentExecutionGrant WHERE runId=?",f.runId);
   await db.agentRun.delete({where:{id:f.runId}});
   await db.job.update({where:{id:f.jobId},data:{adapter:"mock",externalId:""}});
  }
  await tick();
  assert.equal((await db.taskBill.findUniqueOrThrow({where:{jobId:f.jobId}})).status,runtime?"running":"settled");
  assert.equal((await db.userWallet.findUniqueOrThrow({where:{userId:f.id}})).frozenFen,runtime?100:0);
  assert.equal((await db.analysisPlan.findUniqueOrThrow({where:{id:planId}})).status==="confirming",runtime);
 }
});
test("retained first batch does not starve later ordinary terminal bills",async()=>{
 const retained=[];
 for(let i=0;i<25;i++) {
  const f=await seed("local",true);retained.push(f);
  await db.job.update({where:{id:f.jobId},data:{updatedAt:new Date(1000+i)}});
 }
 const ordinary=await seed("local",true);
 await db.$executeRawUnsafe("DELETE FROM AgentExecutionGrant WHERE runId=?",ordinary.runId);
 await db.agentRun.delete({where:{id:ordinary.runId}});
 await db.job.update({where:{id:ordinary.jobId},data:{adapter:"mock",externalId:"",updatedAt:new Date(2000)}});
 await tick();
 assert.equal((await db.taskBill.findUniqueOrThrow({where:{jobId:ordinary.jobId}})).status,"running");
 await tick();
 assert.equal((await db.taskBill.findUniqueOrThrow({where:{jobId:ordinary.jobId}})).status,"settled");
 for(const f of retained) assert.equal((await db.taskBill.findUniqueOrThrow({where:{jobId:f.jobId}})).status,"running");
});
test("terminal sweep skips runtime and broken bindings or absent schema cannot close funds",async()=>{
 const terminal=await seed("local",true);await tick(terminal.jobId);assert.equal((await db.taskBill.findUniqueOrThrow({where:{jobId:terminal.jobId}})).status,"running");
 const bad=await seed("local");await db.job.update({where:{id:bad.jobId},data:{externalId:"agent-runtime:wrong"}});await tick(bad.jobId);assert.equal((await db.taskBill.findUniqueOrThrow({where:{jobId:bad.jobId}})).status,"running");assert.equal((await db.agentRun.findUniqueOrThrow({where:{id:bad.runId}})).cancelRequestedAt,null);
 const missing=await seed("control"),old=await seed("local");await db.$executeRawUnsafe("DROP TABLE AgentExecutionGrant");
 await db.$executeRawUnsafe("CREATE TABLE AgentExecutionGrant (runId TEXT)"); await tick(old.jobId); assert.equal((await db.taskBill.findUniqueOrThrow({where:{jobId:old.jobId}})).status,"running"); assert.ok((await db.agentRun.findUniqueOrThrow({where:{id:old.runId}})).cancelRequestedAt);
 await db.$executeRawUnsafe("DROP TABLE AgentExecutionGrant");await tick(missing.jobId);assert.equal((await db.taskBill.findUniqueOrThrow({where:{jobId:missing.jobId}})).status,"running");assert.ok((await db.agentRun.findUniqueOrThrow({where:{id:missing.runId}})).cancelRequestedAt);
});

test("drifted duplicate runtime bindings and null external ID are blocked without choosing a run",async()=>{
 const { DatabaseSync }=await import("node:sqlite");
 const raw=new DatabaseSync(":memory:");
 raw.exec(`CREATE TABLE Job(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,planId TEXT,adapter TEXT,externalId TEXT,workflowMetaJson TEXT);
 CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,planId TEXT,billingJobId TEXT,cancelRequestedAt INTEGER);
 CREATE TABLE TaskBill(jobId TEXT,status TEXT,frozenFen INTEGER);
 INSERT INTO Job VALUES('j','u','p',NULL,'agent-runtime','agent-runtime:r1','{}');
 INSERT INTO AgentRun VALUES('r1','u','p',NULL,'j',NULL),('r2','u','p',NULL,'j',NULL);
 INSERT INTO TaskBill VALUES('j','running',100);`);
 const { runtimeWatchdogIntent }=await import("../src/lib/billing/runtime-watchdog");
 const dbAdapter={transaction:async <T>(fn:(tx:any)=>Promise<T>):Promise<T>=>{
  raw.exec("BEGIN IMMEDIATE");try {const result=await fn({execute:async(sql:string,...args:any[])=>Number(raw.prepare(sql).run(...args).changes),query:async(sql:string,...args:any[])=>raw.prepare(sql).all(...args)});raw.exec("COMMIT");return result;}catch(e){raw.exec("ROLLBACK");throw e;}
 }};
 try {
  assert.equal(await runtimeWatchdogIntent(dbAdapter,"j",true),"blocked");
  assert.deepEqual(raw.prepare("SELECT id,cancelRequestedAt FROM AgentRun ORDER BY id").all().map(r=>[r.id,r.cancelRequestedAt]),[["r1",null],["r2",null]]);
  assert.equal(raw.prepare("SELECT frozenFen FROM TaskBill").get()?.frozenFen,100);
  raw.exec("DELETE FROM AgentRun WHERE id='r2'; UPDATE Job SET externalId=NULL");
  assert.equal(await runtimeWatchdogIntent(dbAdapter,"j",true),"blocked");
  assert.equal(raw.prepare("SELECT cancelRequestedAt FROM AgentRun").get()?.cancelRequestedAt,null);
  assert.equal(raw.prepare("SELECT frozenFen FROM TaskBill").get()?.frozenFen,100);
 } finally {raw.close();}
});
