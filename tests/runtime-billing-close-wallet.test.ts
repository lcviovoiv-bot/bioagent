import { test,before,after } from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {execFileSync} from "node:child_process";
import type {PrismaClient} from "@prisma/client";
import {EXECUTION_GRANT_SQLITE_DDL,prismaGrantDatabase} from "../src/lib/agent/runtime/a1-execution-grant-store";
import {CLOSE_EVIDENCE_DDL,CLOSE_INTENT_DDL,CLOSE_INDEX_DDLS,runtimeRevisionSetDigest,prepareRuntimeClose} from "../src/lib/agent/runtime/runtime-billing-close-intent";
const dir=mkdtempSync(join(tmpdir(),"close-wallet-")),path=join(dir,"owned.sqlite");
process.env.DATABASE_URL=`file:${path.replaceAll("\\","/")}`;
let db:PrismaClient, wallet:typeof import("../src/lib/billing/wallet"), usage:typeof import("../src/lib/organizations/usage"), billing:typeof import("../src/lib/billing/plan-confirm-freeze");
before(async()=>{
 const {DatabaseSync}=await import("node:sqlite");const initial=new DatabaseSync(path);initial.close();
 execFileSync(process.execPath,[resolve("node_modules/prisma/build/index.js"),"db","push","--skip-generate"],{env:process.env,stdio:"pipe"});
 db=(await import("../src/lib/db")).prisma;
 for(const name of ["AgentExecutionGrant","RuntimeBillingCloseIntent","RuntimeBillingCloseEvidence","RuntimePrestartFailureFence"])await db.$executeRawUnsafe(`DROP TABLE ${name}`);
 for(const ddl of [EXECUTION_GRANT_SQLITE_DDL,CLOSE_EVIDENCE_DDL,CLOSE_INTENT_DDL,...CLOSE_INDEX_DDLS])await db.$executeRawUnsafe(ddl);
 const {OUTCOME_DISPATCH_DDL}=await import("../src/lib/agent/runtime/runtime-execution-outcome-store");const schema=new DatabaseSync(path);try{schema.exec(OUTCOME_DISPATCH_DDL);/* The close guard re-checks the prestart-fence schema before any money moves; an un-migrated test database can never reach the wallet path. Apply the reviewed migration instead of leaving the guard to fail closed. */schema.exec(readFileSync(resolve("prisma/sql/20261102_runtime_prestart_failure_fence.sql"),"utf8"));}finally{schema.close();}wallet=await import("../src/lib/billing/wallet");usage=await import("../src/lib/organizations/usage");billing=await import("../src/lib/billing/plan-confirm-freeze");
});
after(async()=>{if(db)await db.$disconnect();rmSync(dir,{recursive:true,force:true});});
let sequence=0;
async function seed(opts:{authority?:"local"|"control";runtime?:boolean}={}) {
 const n=++sequence,user=`cw-user-${n}`,jobId=`cw-job-${n}`,runId=`cw-run-${n}`,projectId=`cw-project-${n}`,billId=`cw-bill-${n}`,runtime=opts.runtime!==false,authority=opts.authority??"local";
 await db.user.create({data:{id:user,nickname:user,orgName:"test",phone:`136${String(n).padStart(8,'0')}`,wallet:{create:{availableFen:500,frozenFen:100}}}});
 await db.project.create({data:{id:projectId,userId:user,name:"test"}});
 await db.job.create({data:{id:jobId,userId:user,projectId,pipelineId:"test",adapter:runtime?"agent-runtime":"mock",externalId:runtime?`agent-runtime:${runId}`:"",status:"running",cpus:1,memMb:1,timeSec:1,bill:{create:{id:billId,userId:user,estimateFen:100,frozenFen:100,billingAuthority:authority,controlBillId:authority==='control'?`remote-${n}`:''}}}});
 if(runtime){await db.agentRun.create({data:{id:runId,userId:user,projectId,status:"completed",engineVersion:"test",idempotencyKey:runId,inputHash:"a",billingJobId:jobId}});await db.agentPlanRevision.create({data:{id:`rev-${n}`,runId,revision:1,status:"approved",planJson:"{}",budgetJson:"{}",inputHash:"a"}});}
 return {user,jobId,runId,projectId,billId,authority,rev:`rev-${n}`,remote:authority==='control'?`remote-${n}`:''};
}
type Seed=Awaited<ReturnType<typeof seed>>;
async function syntheticEvidence(f:Seed, mode:'settle'|'forfeit'='settle',amount=40){
 // Synthetic fixture only: these digests do not prove cleanup or real funding.
 const adapter=prismaGrantDatabase(db);await adapter.transaction(async tx=>{const revisions=await runtimeRevisionSetDigest(tx,f.runId);
 await tx.execute("INSERT INTO RuntimeBillingCloseEvidence VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",f.runId,f.jobId,f.billId,'dispatch-grant-v1','completed',mode,amount,'synthetic-test',revisions,'a'.repeat(64),f.authority,f.remote,'b'.repeat(64),'c'.repeat(64));});
}
async function financialSnapshot(f:Seed){return {wallet:await db.userWallet.findUniqueOrThrow({where:{userId:f.user}}),bill:await db.taskBill.findUniqueOrThrow({where:{id:f.billId}}),ledgers:await db.walletLedger.count({where:{billId:f.billId}})};}
async function assertFrozen(f:Seed){const s=await financialSnapshot(f);assert.equal(s.wallet.availableFen,500);assert.equal(s.wallet.frozenFen,100);assert.equal(s.bill.status,'running');assert.equal(s.ledgers,0);}
test("without evidence, with historical active execution, or absent schema, wallet cannot move",async()=>{
 for(const cause of ['missing-evidence','old-active','missing-schema'] as const){const f=await seed();
  if(cause==='old-active'){await syntheticEvidence(f);await db.$executeRawUnsafe("INSERT INTO AgentExecutionGrant VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",f.runId,'old',f.user,f.projectId,'d','m','d','h','claimed','e','i','n',1,5000,0,null);}
  if(cause==='missing-schema')await db.$executeRawUnsafe('DROP TABLE RuntimeBillingCloseIntent');
  await assert.rejects(wallet.settleBill({billId:f.billId,actualFen:40}));await assertFrozen(f);
  if(cause==='missing-schema'){await db.$executeRawUnsafe(CLOSE_INTENT_DDL);for(const ddl of CLOSE_INDEX_DDLS)await db.$executeRawUnsafe(ddl);}
 }
});
test("local settle completes intent and ledger atomically, replay and reverse mode never double debit",async()=>{
 const f=await seed();await syntheticEvidence(f);await wallet.settleBill({billId:f.billId,actualFen:40});
 const s=await financialSnapshot(f);assert.equal(s.wallet.availableFen,560);assert.equal(s.wallet.frozenFen,0);assert.equal(s.bill.status,'settled');assert.equal(s.bill.actualFen,40);assert.equal(s.ledgers,1);
 const [intent]=await db.$queryRawUnsafe<{state:string}[]>('SELECT state FROM RuntimeBillingCloseIntent WHERE runId=?',f.runId);assert.equal(intent.state,'completed');
 await wallet.settleBill({billId:f.billId,actualFen:40});await assert.rejects(wallet.forfeitBill({billId:f.billId,actualFen:40}));
 const after=await financialSnapshot(f);assert.equal(after.wallet.availableFen,560);assert.equal(after.wallet.frozenFen,0);assert.equal(after.ledgers,1);assert.equal(after.bill.status,'settled');
});
test("local forfeit completes once and reverse settlement cannot double debit",async()=>{
 const f=await seed();await syntheticEvidence(f,'forfeit',40);await wallet.forfeitBill({billId:f.billId,actualFen:40});
 const s=await financialSnapshot(f);assert.equal(s.wallet.availableFen,560);assert.equal(s.wallet.frozenFen,0);assert.equal(s.bill.status,'forfeit');assert.equal(s.ledgers,1);
 const [intent]=await db.$queryRawUnsafe<{state:string}[]>('SELECT state FROM RuntimeBillingCloseIntent WHERE runId=?',f.runId);assert.equal(intent.state,'completed');
 await wallet.forfeitBill({billId:f.billId,actualFen:40});await assert.rejects(wallet.settleBill({billId:f.billId,actualFen:40}));const after=await financialSnapshot(f);assert.equal(after.wallet.availableFen,560);assert.equal(after.ledgers,1);
});
test("intent completion failure rolls back wallet, bill, ledger and intent",async()=>{
 const f=await seed();await syntheticEvidence(f);
 await db.$executeRawUnsafe("CREATE TRIGGER reject_close_complete BEFORE UPDATE ON RuntimeBillingCloseIntent WHEN NEW.state='completed' BEGIN SELECT RAISE(ABORT,'synthetic_commit_failure'); END");
 try {await assert.rejects(wallet.settleBill({billId:f.billId,actualFen:40}));await assertFrozen(f);
  const rows=await db.$queryRawUnsafe<{n:bigint}[]>('SELECT count(*) AS n FROM RuntimeBillingCloseIntent WHERE runId=?',f.runId);assert.equal(Number(rows[0].n),0);
 }finally{await db.$executeRawUnsafe('DROP TRIGGER reject_close_complete');}
});
test("organization reservation remains held until funds are confirmed",async()=>{
 const f=await seed();await syntheticEvidence(f);const org=`org-${f.user}`,window='2026-11-02';
 await db.organizationUsageWindow.create({data:{organizationId:org,windowKey:window,timezone:'UTC',reservedFen:100,activeCount:1}});
 await db.organizationUsageReservation.create({data:{organizationId:org,userId:f.user,jobId:f.jobId,windowKey:window,timezone:'UTC',reservedFen:100,cpus:1,memMb:1}});
 await assert.rejects(usage.closeOrganizationUsage(f.jobId,40));
 const reservation=await db.organizationUsageReservation.findUniqueOrThrow({where:{jobId:f.jobId}}),w=await db.organizationUsageWindow.findUniqueOrThrow({where:{organizationId_windowKey:{organizationId:org,windowKey:window}}});
 assert.equal(reservation.status,'reserved');assert.equal(w.reservedFen,100);assert.equal(w.activeCount,1);await assertFrozen(f);
});
test("legacy control adapter rejects runtime before HTTP",async()=>{
 const f=await seed({authority:'control'});await syntheticEvidence(f);const old=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('unexpected network');};
 try{await assert.rejects(billing.closeJobBill({billId:f.billId,jobId:f.jobId,actualFen:40,mode:'settle'}),/runtime_control_close_adapter_required/);assert.equal(calls,0);await assertFrozen(f);}finally{globalThis.fetch=old;}
});
test("ordinary job ID cannot disguise a runtime control bill",async()=>{
 const runtime=await seed({authority:'control'}),ordinary=await seed({runtime:false});
 await syntheticEvidence(runtime);const old=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;throw Error('unexpected network');};
 try {
  await assert.rejects(billing.closeJobBill({billId:runtime.billId,jobId:ordinary.jobId,actualFen:40,mode:'settle'}),/close_bill_job_mismatch/);
  assert.equal(calls,0);await assertFrozen(runtime);await assertFrozen(ordinary);
 } finally {globalThis.fetch=old;}
});
test("closed runtime bills cannot skip intent or amount reconciliation",async()=>{
 for(const authority of ['local','control'] as const) for(const mode of ['settled','forfeit'] as const) {
  const f=await seed({authority});await syntheticEvidence(f);
  await prismaGrantDatabase(db).transaction(tx=>prepareRuntimeClose(tx,f.runId));
  await db.taskBill.update({where:{id:f.billId},data:{status:mode,actualFen:mode==='settled'?39:40}});
  const old=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw Error('unexpected network');};
  try {
   await assert.rejects(billing.closeJobBill({billId:f.billId,jobId:f.jobId,actualFen:40,mode:'settle'}),/runtime_close_ledger_unconfirmed|runtime_control_close_adapter_required/);
   assert.equal(calls,0);
   assert.equal((await db.$queryRawUnsafe<{state:string}[]>('SELECT state FROM RuntimeBillingCloseIntent WHERE runId=?',f.runId))[0].state,'prepared');
   assert.equal((await db.userWallet.findUniqueOrThrow({where:{userId:f.user}})).frozenFen,100);
   assert.equal(await db.walletLedger.count({where:{billId:f.billId}}),0);
  } finally {globalThis.fetch=old;}
 }
});
test("a permanent close fence rejects local freeze retries before wallet movement",async()=>{
 for(const completed of [false,true]) {
  const f=await seed();await syntheticEvidence(f);
  if(completed) await wallet.settleBill({billId:f.billId,actualFen:40});
  else await prismaGrantDatabase(db).transaction(tx=>prepareRuntimeClose(tx,f.runId));
  const before=await financialSnapshot(f);
  await assert.rejects(wallet.freezeForJob({userId:f.user,jobId:f.jobId,pipelinePriceFen:0,cpus:1,timeSec:1}),/runtime_close_fenced/);
  assert.deepEqual(await financialSnapshot(f),before);
 }
});
test("runtime control funding remains disabled before an outbound freeze",async()=>{
 // Pin frozen: biomni gate funds runtime as usage and would throw usage_bill_conflict first.
 const previousGate=process.env.BIOGENIUS_A1_GATE;
 process.env.BIOGENIUS_A1_GATE='frozen';
 const f=await seed({authority:'control'}),proxy=process.env.BIOGENIUS_CONTROL_PROXY,old=globalThis.fetch;let calls=0;
 process.env.BIOGENIUS_CONTROL_PROXY='1';globalThis.fetch=async()=>{calls++;throw Error('unexpected network');};
 try {
  await assert.rejects(billing.freezeForPlanConfirm({userId:f.user,jobId:f.jobId,pipelinePriceFen:0,cpus:1,timeSec:1},{request:new Request('http://localhost/test')}),/runtime_control_funding_adapter_required/);
  assert.equal(calls,0);await assertFrozen(f);
 } finally {
  if(proxy===undefined)delete process.env.BIOGENIUS_CONTROL_PROXY;else process.env.BIOGENIUS_CONTROL_PROXY=proxy;
  globalThis.fetch=old;
  if(previousGate===undefined)delete process.env.BIOGENIUS_A1_GATE;else process.env.BIOGENIUS_A1_GATE=previousGate;
 }
});
test("first freeze cannot debit another owner's wallet",async()=>{
 const owner=await seed(),other=await seed();
 await db.taskBill.delete({where:{id:owner.billId}});
 const beforeOwner=await db.userWallet.findUniqueOrThrow({where:{userId:owner.user}});
 const beforeOther=await financialSnapshot(other),ledgers=await db.walletLedger.count();
 await assert.rejects(wallet.freezeForJob({userId:other.user,jobId:owner.jobId,pipelinePriceFen:10,cpus:1,timeSec:1}),/freeze_job_owner_mismatch/);
 assert.deepEqual(await db.userWallet.findUniqueOrThrow({where:{userId:owner.user}}),beforeOwner);
 assert.deepEqual(await financialSnapshot(other),beforeOther);
 assert.equal(await db.taskBill.count({where:{jobId:owner.jobId}}),0);
 assert.equal(await db.walletLedger.count(),ledgers);
});

test("local freeze rejects runtime control or unknown authority before wallet movement",async()=>{
 // Pin frozen: biomni gate takes the usage-funding path before local authority checks.
 const previousGate=process.env.BIOGENIUS_A1_GATE;
 process.env.BIOGENIUS_A1_GATE='frozen';
 const oldProxy=process.env.BIOGENIUS_CONTROL_PROXY;
 process.env.BIOGENIUS_CONTROL_PROXY='0';
 try {
  for(const metadata of [{billingAuthority:'control'},{billingAuthority:'local',controlBilled:true},{}, {billingAuthority:'unknown'}]) {
   const f=await seed();await db.taskBill.delete({where:{id:f.billId}});
   await db.job.update({where:{id:f.jobId},data:{workflowMetaJson:JSON.stringify(metadata)}});
   const before=await db.userWallet.findUniqueOrThrow({where:{userId:f.user}}),ledgers=await db.walletLedger.count();
   const input={userId:f.user,jobId:f.jobId,pipelinePriceFen:10,cpus:1,timeSec:1};
   await assert.rejects(wallet.freezeForJob(input),/runtime_local_funding_authority_required/);
   await assert.rejects(billing.freezeForPlanConfirm(input,{request:new Request('http://localhost/test')}),/runtime_local_funding_authority_required/);
   assert.deepEqual(await db.userWallet.findUniqueOrThrow({where:{userId:f.user}}),before);
   assert.equal(await db.taskBill.count({where:{jobId:f.jobId}}),0);assert.equal(await db.walletLedger.count(),ledgers);
  }
  const f=await seed({authority:'control'});
  await db.job.update({where:{id:f.jobId},data:{workflowMetaJson:JSON.stringify({billingAuthority:'local'})}});
  const before=await financialSnapshot(f);
  await assert.rejects(wallet.freezeForJob({userId:f.user,jobId:f.jobId,pipelinePriceFen:10,cpus:1,timeSec:1}),/runtime_local_funding_authority_required/);
  assert.deepEqual(await financialSnapshot(f),before);
 } finally {
  if(oldProxy===undefined)delete process.env.BIOGENIUS_CONTROL_PROXY;else process.env.BIOGENIUS_CONTROL_PROXY=oldProxy;
  if(previousGate===undefined)delete process.env.BIOGENIUS_A1_GATE;else process.env.BIOGENIUS_A1_GATE=previousGate;
 }
});

test("first runtime freeze requires an uncancelled approval and remains idempotent",async()=>{
 const env={NODE_ENV:process.env.NODE_ENV,BIOGENIUS_TEST_MODE:process.env.BIOGENIUS_TEST_MODE,BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE:process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE};
 process.env.NODE_ENV='test';process.env.BIOGENIUS_TEST_MODE='1';process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE='1';
 const funding=await import('../src/lib/agent/runtime/runtime-funding-origin'),context=await import('../src/lib/agent/runtime/runtime-funding-context');
 const verifier:import('../src/lib/agent/runtime/runtime-funding-origin').FundingEpochVerifier=async c=>({authorized:true,epochId:c.epochId,protocol:c.protocol,authority:c.authority,scopeJson:c.scopeJson,evidenceDigest:c.evidenceDigest});
 context.setFundingFixtureResolverForTests(async i=>({epochId:`epoch-${i.userId}`,options:{testOnlyVerifier:verifier}}));
 try {
 for(const name of ['RuntimeFundingDecision','RuntimeFundingOrigin','RuntimeFundingEpoch']) {const count=await db.$queryRawUnsafe<{n:bigint}[]>(`SELECT count(*) n FROM ${name}`);assert.equal(Number(count[0].n),0);await db.$executeRawUnsafe(`DROP TABLE ${name}`);}
 for(const ddl of [...funding.FUNDING_TABLE_DDLS,...funding.FUNDING_INDEX_DDLS,...funding.FUNDING_TRIGGER_DDLS])await db.$executeRawUnsafe(ddl);
 const n=++sequence,user=`fresh-wallet-user-${n}`,projectId=`fresh-wallet-project-${n}`,runId=`fresh-wallet-run-${n}`,jobId=`ar_${runId}`;
 await db.user.create({data:{id:user,nickname:user,orgName:'test',phone:`136${String(n).padStart(8,'0')}`,wallet:{create:{availableFen:500,frozenFen:0}}}});await db.project.create({data:{id:projectId,userId:user,name:'test'}});
 const scopeJson=JSON.stringify({projectId,userId:user,version:1}),evidenceJson=JSON.stringify({deploymentId:'synthetic',inFlightReconciled:true,oldEntrypointsDisabled:true,verificationRecordId:'synthetic'}),epoch={epochId:`epoch-${user}`,protocol:'local-funding-origin-v1' as const,authority:'local' as const,scopeJson,evidenceJson};
 await db.$executeRawUnsafe('INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)',epoch.epochId,epoch.protocol,epoch.authority,scopeJson,evidenceJson,funding.fundingEpochDigest(epoch),'active');
 await db.$transaction(async tx=>{await tx.agentRun.create({data:{id:runId,userId:user,projectId,status:'waiting_for_approval',engineVersion:'test',idempotencyKey:runId,inputHash:'a'}});await funding.insertNewFundingOrigin({execute:(sql,...v)=>tx.$executeRawUnsafe(sql,...v),query:<T>(sql:string,...v:(string|number|null)[])=>tx.$queryRawUnsafe<T[]>(sql,...v)},{runId,jobId,userId:user,projectId,epochId:epoch.epochId},{testOnlyVerifier:verifier});});
 await db.job.create({data:{id:jobId,userId:user,projectId,pipelineId:'test',adapter:'agent-runtime',externalId:`agent-runtime:${runId}`,status:'queued',cpus:1,memMb:1,timeSec:1,workflowMetaJson:JSON.stringify({billingAuthority:'local'})}});await db.agentRun.update({where:{id:runId},data:{billingJobId:jobId}});
 const f={user,jobId,runId};
 const input={userId:f.user,jobId:f.jobId,pipelinePriceFen:10,cpus:1,timeSec:1};
 const before=await db.userWallet.findUniqueOrThrow({where:{userId:f.user}}),ledgers=await db.walletLedger.count();
 for(const state of [
  {status:'cancelled',cancelRequestedAt:null,startedAt:null},
  {status:'queued',cancelRequestedAt:null,startedAt:null},
  {status:'approving',cancelRequestedAt:new Date(),startedAt:null},
  {status:'approving',cancelRequestedAt:null,startedAt:new Date()},
 ]) {
  await db.agentRun.update({where:{id:f.runId},data:state});
  await assert.rejects(wallet.freezeForJob(input),/runtime_funding_not_approving/);
  assert.deepEqual(await db.userWallet.findUniqueOrThrow({where:{userId:f.user}}),before);
  assert.equal(await db.taskBill.count({where:{jobId:f.jobId}}),0);assert.equal(await db.walletLedger.count(),ledgers);
 }
 await db.agentRun.update({where:{id:f.runId},data:{status:'approving',cancelRequestedAt:null,startedAt:null}});
 const first=await wallet.freezeForJob(input);
 assert.ok(first.frozenFen>0);
 assert.equal(first.wallet.availableFen,before.availableFen-first.frozenFen);
 assert.equal(first.wallet.frozenFen,before.frozenFen+first.frozenFen);
 await db.agentRun.update({where:{id:f.runId},data:{status:'queued'}});
 const replay=await wallet.freezeForJob(input);
 assert.equal(replay.bill.id,first.bill.id);assert.deepEqual(replay.wallet,first.wallet);
 assert.equal(await db.walletLedger.count(),ledgers+1);
 } finally {context.setFundingFixtureResolverForTests(undefined);for(const [key,value] of Object.entries(env)){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});

test("terminal billing failure preserves funds and records only one bounded retry event",async()=>{
 const {attemptTerminalBillingClose}=await import('../src/lib/agent/runtime/terminal-billing');
 const f=await seed();const before=await financialSnapshot(f);
 await attemptTerminalBillingClose(f.runId,'completed');await attemptTerminalBillingClose(f.runId,'completed');
 assert.deepEqual(await financialSnapshot(f),before);
 const run=await db.agentRun.findUniqueOrThrow({where:{id:f.runId}});assert.equal(run.status,'completed');assert.equal(run.billingSettledAt,null);
 const events=await db.agentRunEvent.findMany({where:{runId:f.runId,type:'billing_close_pending'}});
 assert.equal(events.length,1);assert.deepEqual(JSON.parse(events[0].payloadJson),{reason:'close_evidence_missing',retry:'terminal_billing_reconciler'});
});

test("pending observation failure cannot throw or release terminal funds",async()=>{
 const {attemptTerminalBillingClose}=await import('../src/lib/agent/runtime/terminal-billing');const f=await seed();const before=await financialSnapshot(f);
 await db.$executeRawUnsafe("CREATE TRIGGER reject_pending_event BEFORE INSERT ON AgentRunEvent WHEN NEW.type='billing_close_pending' BEGIN SELECT RAISE(ABORT,'private diagnostic must not escape'); END");
 try {await attemptTerminalBillingClose(f.runId,'completed');assert.deepEqual(await financialSnapshot(f),before);
  assert.equal((await db.agentRun.findUniqueOrThrow({where:{id:f.runId}})).billingSettledAt,null);
  assert.equal(await db.agentRunEvent.count({where:{runId:f.runId}}),0);
 }finally{await db.$executeRawUnsafe('DROP TRIGGER reject_pending_event');}
});

test("terminal billing observer does not reset settled state or classify running tasks",async()=>{
 const {attemptTerminalBillingClose}=await import('../src/lib/agent/runtime/terminal-billing');
 const active=await seed();await db.agentRun.update({where:{id:active.runId},data:{status:'running'}});
 await attemptTerminalBillingClose(active.runId,'completed');assert.equal(await db.agentRunEvent.count({where:{runId:active.runId}}),0);await assertFrozen(active);
 const settled=await seed();const at=new Date();await db.agentRun.update({where:{id:settled.runId},data:{billingSettledAt:at}});
 const before=await financialSnapshot(settled);await attemptTerminalBillingClose(settled.runId,'completed');
 assert.deepEqual(await financialSnapshot(settled),before);assert.equal((await db.agentRun.findUniqueOrThrow({where:{id:settled.runId}})).billingSettledAt?.getTime(),at.getTime());
 assert.equal(await db.agentRunEvent.count({where:{runId:settled.runId}}),0);
});

test("a committed wallet close survives mirror failure and retry never charges twice",async()=>{
 const {attemptTerminalBillingClose}=await import('../src/lib/agent/runtime/terminal-billing');
 const f=await seed();await syntheticEvidence(f);
 await db.$executeRawUnsafe("CREATE TRIGGER reject_terminal_mirror BEFORE UPDATE OF status ON Job WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT,'private-provider-diagnostic'); END");
 try {
  await attemptTerminalBillingClose(f.runId,'completed');
  const s=await financialSnapshot(f);assert.equal(s.bill.status,'settled');assert.equal(s.wallet.availableFen,560);assert.equal(s.wallet.frozenFen,0);assert.equal(s.ledgers,1);
  assert.equal((await db.$queryRawUnsafe<{state:string}[]>('SELECT state FROM RuntimeBillingCloseIntent WHERE runId=?',f.runId))[0].state,'completed');
  assert.equal((await db.agentRun.findUniqueOrThrow({where:{id:f.runId}})).billingSettledAt,null);
  const event=await db.agentRunEvent.findFirstOrThrow({where:{runId:f.runId,type:'billing_close_pending'}});
  assert.deepEqual(JSON.parse(event.payloadJson),{reason:'settlement_unconfirmed',retry:'terminal_billing_reconciler'});
 } finally {await db.$executeRawUnsafe('DROP TRIGGER reject_terminal_mirror');}
 await attemptTerminalBillingClose(f.runId,'completed');
 const after=await financialSnapshot(f);assert.equal(after.ledgers,1);assert.equal(after.wallet.availableFen,560);assert.equal(after.wallet.frozenFen,0);
 assert.ok((await db.agentRun.findUniqueOrThrow({where:{id:f.runId}})).billingSettledAt);
 assert.equal((await db.job.findUniqueOrThrow({where:{id:f.jobId}})).status,'completed');
 assert.equal(await db.agentRunEvent.count({where:{runId:f.runId,type:'billing_close_pending'}}),1);
});

test("concurrent terminal close failures converge on one pending observation",async()=>{
 const {attemptTerminalBillingClose}=await import('../src/lib/agent/runtime/terminal-billing');
 const f=await seed();await Promise.all([attemptTerminalBillingClose(f.runId,'completed'),attemptTerminalBillingClose(f.runId,'completed')]);
 assert.equal(await db.agentRunEvent.count({where:{runId:f.runId,type:'billing_close_pending'}}),1);await assertFrozen(f);
});

test("freeze recovery settles a terminal runtime only from its canonical close evidence", async () => {
  const f = await seed();
  const { planStuckFreezeRelease, applyStuckFreezeRelease } = await import("../src/lib/billing/release-stuck-freezes");
  const candidate = (await planStuckFreezeRelease()).candidates.find((row) => row.billId === f.billId);
  assert.ok(candidate);
  assert.equal(candidate.closer, "runtime");
  assert.equal(candidate.chargeFen, null);
  const missing = await applyStuckFreezeRelease([candidate]);
  assert.equal(missing.failed.length, 1);
  await assertFrozen(f);

  await syntheticEvidence(f, "settle", 40);
  const closed = await applyStuckFreezeRelease([candidate]);
  assert.deepEqual(closed.applied, [{ jobId: f.jobId, billId: f.billId, mode: "settle", chargeFen: 40, releaseFen: 60 }]);
  assert.equal(closed.failed.length, 0);
  assert.equal((await db.job.findUniqueOrThrow({ where: { id: f.jobId } })).status, "completed");
  assert.ok((await db.agentRun.findUniqueOrThrow({ where: { id: f.runId } })).billingSettledAt);
  await applyStuckFreezeRelease([candidate]);
  assert.equal((await financialSnapshot(f)).ledgers, 1);
});

test("ordinary wallet closes without runtime schema",async()=>{
 const f=await seed({runtime:false});await db.$executeRawUnsafe('DROP TABLE RuntimeBillingCloseIntent');await db.$executeRawUnsafe('DROP TABLE RuntimeBillingCloseEvidence');await db.$executeRawUnsafe('DROP TABLE AgentExecutionGrant');
 await wallet.forfeitBill({billId:f.billId,actualFen:40});const s=await financialSnapshot(f);assert.equal(s.bill.status,'forfeit');assert.equal(s.wallet.frozenFen,0);assert.equal(s.wallet.availableFen,560);assert.equal(s.ledgers,1);
});
