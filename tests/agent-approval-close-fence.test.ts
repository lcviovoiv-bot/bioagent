import { PROVENANCE_DDL, PROVENANCE_TRIGGERS } from '../src/lib/agent/runtime/runtime-execution-provenance';
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {execFileSync} from 'node:child_process';
import type {PrismaClient} from '@prisma/client';
import {EXECUTION_GRANT_SQLITE_DDL} from '../src/lib/agent/runtime/a1-execution-grant-schema';
import {CLOSE_EVIDENCE_DDL,CLOSE_INTENT_DDL,CLOSE_INDEX_DDLS} from '../src/lib/agent/runtime/runtime-billing-close-intent';
const dir=mkdtempSync(join(tmpdir(),'approval-fence-')),path=join(dir,'owned.sqlite');process.env.DATABASE_URL=`file:${path.replaceAll('\\','/')}`;process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE='1';process.env.BIOGENIUS_A1_GATE='frozen';
let db:PrismaClient,createSession:typeof import('../src/lib/auth').createUserSession,createRun:typeof import('../src/app/api/agent-runs/route').POST,approve:typeof import('../src/app/api/agent-runs/[id]/plans/[revision]/approve/route').POST;
before(async()=>{const {DatabaseSync}=await import('node:sqlite');const initial=new DatabaseSync(path);initial.close();execFileSync(process.execPath,[resolve('node_modules/prisma/build/index.js'),'db','push','--skip-generate'],{env:process.env,stdio:'pipe'});
 db=(await import('../src/lib/db')).prisma;
 const empty=await db.$queryRawUnsafe<{n:bigint}[]>('SELECT count(*) AS n FROM RuntimeExecutionProvenance');assert.equal(Number(empty[0].n),0);
 // `db push` cannot express the CHECK constraints/triggers the guarded close
 // and funding paths re-read from sqlite_master; install the reviewed DDL.
 {const migrated=new DatabaseSync(path);try{const {installCanonicalRuntimeSchema}=await import('./fixtures/runtime-schema-setup');installCanonicalRuntimeSchema(migrated);}finally{migrated.close();}}
 const {setFundingFixtureResolverForTests}=await import('../src/lib/agent/runtime/runtime-funding-context');const {runtimeFixtureVerifier}=await import('./fixtures/runtime-schema-setup');
 setFundingFixtureResolverForTests(async identity=>({epochId:'fixture-'+identity.userId,options:{testOnlyVerifier:runtimeFixtureVerifier}}));
 createSession=(await import('../src/lib/auth')).createUserSession;createRun=(await import('../src/app/api/agent-runs/route')).POST;approve=(await import('../src/app/api/agent-runs/[id]/plans/[revision]/approve/route')).POST;});
after(async()=>{if(db)await db.$disconnect();rmSync(dir,{recursive:true,force:true});});
let seq=0;
async function seed(){const n=++seq,userId=`approve-fence-${n}`;await db.user.create({data:{id:userId,nickname:userId,orgName:'test',phone:`135${String(n).padStart(8,'0')}`,wallet:{create:{availableFen:50000,frozenFen:0}}}});
 const project=await db.project.create({data:{userId,name:'test'}});const plan=await db.analysisPlan.create({data:{userId,projectId:project.id,pipelineId:'biogenius-v1',status:'locked',paramsJson:JSON.stringify({inputFileIds:[]}),cpus:2,memMb:1024,timeSec:30,sampleCount:1,estimateFen:0}});const token=await createSession(userId);
 // The create route binds a funding origin through a trigger that needs an
 // active epoch for this user/project (synthetic, owned test DB only).
 const {insertRuntimeFundingEpoch}=await import('./fixtures/runtime-schema-setup');await insertRuntimeFundingEpoch(db,{userId,projectId:project.id});
 const response=await createRun(new Request('http://localhost/api/agent-runs',{method:'POST',headers:{'x-auth-token':token,'content-type':'application/json'},body:JSON.stringify({projectId:project.id,planId:plan.id,idempotencyKey:`approval-fence-test-${n}`})}));assert.equal(response.status,201,await response.clone().text());
 const body=await response.json() as {run:{id:string;inputHash:string};planRevision:{budget:unknown}};const request=()=>new Request('http://localhost/approve',{method:'POST',headers:{'x-auth-token':token,'content-type':'application/json'},body:JSON.stringify({inputHash:body.run.inputHash,budget:body.planRevision.budget})});
 return {userId,runId:body.run.id,request,ctx:{params:Promise.resolve({id:body.run.id,revision:'1'})}};}
test('prepared/completed close fence blocks entry to approving without changing revision or funding',async()=>{for(const state of ['prepared','completed']) {const f=await seed();
 await db.$executeRawUnsafe("INSERT INTO RuntimeBillingCloseIntent VALUES (?,?,?,?,?,?,?,?,?,?,?)",f.runId,`old-job-${f.runId}`,`old-bill-${f.runId}`,'local','','settle',0,'synthetic','a'.repeat(64),'b'.repeat(64),state);
 const result=await approve(f.request(),f.ctx);assert.equal(result.status,409);assert.equal((await result.json()).error,'runtime_close_fenced');
 assert.equal((await db.agentRun.findUniqueOrThrow({where:{id:f.runId}})).status,'waiting_for_approval');assert.equal((await db.agentPlanRevision.findFirstOrThrow({where:{runId:f.runId}})).status,'awaiting_approval');assert.equal(await db.job.count({where:{id:`ar_${f.runId}`}}),0);
 }});
test('prepared/completed fence appearing in funding transaction blocks enqueue without funding compensation',async()=>{for(const state of ['prepared','completed']) {const f=await seed();
 await db.$executeRawUnsafe(`CREATE TRIGGER inject_close_intent AFTER INSERT ON TaskBill BEGIN INSERT INTO RuntimeBillingCloseIntent SELECT r.id,NEW.jobId,NEW.id,'local','','settle',0,'synthetic','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','${state}' FROM AgentRun r WHERE r.billingJobId=NEW.jobId; END`);
 try {const result=await approve(f.request(),f.ctx);assert.equal(result.status,409,await result.clone().text());assert.equal((await result.json()).error,'runtime_close_fenced');
 const run=await db.agentRun.findUniqueOrThrow({where:{id:f.runId}});assert.equal(run.status,'approving');const job=await db.job.findUniqueOrThrow({where:{id:`ar_${f.runId}`},include:{bill:true}});
 // The fence fires inside the freeze transaction, so the bill and the freeze
 // roll back together: nothing was compensated and the wallet is untouched.
 assert.equal(job.bill,null);assert.equal((await db.userWallet.findUniqueOrThrow({where:{userId:f.userId}})).frozenFen,0);assert.equal(await db.walletLedger.count({where:{userId:f.userId,kind:'freeze'}}),0);
 } finally{await db.$executeRawUnsafe('DROP TRIGGER inject_close_intent');}
 }});
test('unfenced approval queues normally',async()=>{const f=await seed();const result=await approve(f.request(),f.ctx);assert.equal(result.status,200,await result.clone().text());assert.equal((await db.agentRun.findUniqueOrThrow({where:{id:f.runId}})).status,'queued');});
test('missing close schema fails before approval or funding',async()=>{const f=await seed();await db.$executeRawUnsafe('DROP TABLE RuntimeBillingCloseIntent');const result=await approve(f.request(),f.ctx);assert.equal(result.status,409);assert.equal((await result.json()).error,'close_schema_not_ready');assert.equal((await db.agentRun.findUniqueOrThrow({where:{id:f.runId}})).status,'waiting_for_approval');assert.equal(await db.job.count({where:{id:`ar_${f.runId}`}}),0);});
