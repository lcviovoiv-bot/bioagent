import { PROVENANCE_DDL, PROVENANCE_TRIGGERS } from '../src/lib/agent/runtime/runtime-execution-provenance';
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {execFileSync} from 'node:child_process';
import type {PrismaClient} from '@prisma/client';
import {EXECUTION_GRANT_SQLITE_DDL} from '../src/lib/agent/runtime/a1-execution-grant-schema';
import {CLOSE_EVIDENCE_DDL,CLOSE_INTENT_DDL,CLOSE_INDEX_DDLS} from '../src/lib/agent/runtime/runtime-billing-close-intent';
const dir=mkdtempSync(join(tmpdir(),'approval-fence-')),path=join(dir,'owned.sqlite');process.env.DATABASE_URL=`file:${path.replaceAll('\\','/')}`;process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE='1';process.env.BIOMNI_A1_GATE='frozen';
// Approval refuses a plan no isolated worker could take, and snapshots both
// operator policies, so a case that wants to reach the close fence has to look
// like a runnable installation first.
process.env.BIOMNI_A1_WORKER_URL||='http://127.0.0.1:9';
process.env.BIOMNI_A1_WORKER_TOKEN||='approval-fence-worker-token-not-a-real-secret';
let db:PrismaClient,createSession:typeof import('../src/lib/auth').createUserSession,createRun:typeof import('../src/lib/agent/runtime/submit-and-dispatch').submitRunRequest,approve:typeof import('../src/lib/agent/runtime/approve-and-dispatch').approveAndDispatchRun;
before(async()=>{const {DatabaseSync}=await import('node:sqlite');const initial=new DatabaseSync(path);initial.close();execFileSync(process.execPath,[resolve('node_modules/prisma/build/index.js'),'db','push','--skip-generate'],{env:process.env,stdio:'pipe'});
 db=(await import('../src/lib/db')).prisma;
 const empty=await db.$queryRawUnsafe<{n:bigint}[]>('SELECT count(*) AS n FROM RuntimeExecutionProvenance');assert.equal(Number(empty[0].n),0);
 // `db push` cannot express the CHECK constraints/triggers the guarded close
 // and funding paths re-read from sqlite_master; install the reviewed DDL.
 {const migrated=new DatabaseSync(path);try{const {installCanonicalRuntimeSchema}=await import('./fixtures/runtime-schema-setup');installCanonicalRuntimeSchema(migrated);}finally{migrated.close();}}
 const {setFundingFixtureResolverForTests}=await import('../src/lib/agent/runtime/runtime-funding-context');const {runtimeFixtureVerifier}=await import('./fixtures/runtime-schema-setup');
 setFundingFixtureResolverForTests(async identity=>({epochId:'fixture-'+identity.userId,options:{testOnlyVerifier:runtimeFixtureVerifier}}));
 createSession=(await import('../src/lib/auth')).createUserSession;createRun=(await import('../src/lib/agent/runtime/submit-and-dispatch')).submitRunRequest;approve=(await import('../src/lib/agent/runtime/approve-and-dispatch')).approveAndDispatchRun;});
after(async()=>{if(db)await db.$disconnect();rmSync(dir,{recursive:true,force:true});});
let seq=0;
async function seedRuntimePolicies(){const model=await db.platformConfig.findFirst({where:{namespace:'model-routing',key:'a1-platform-model-policy'},select:{id:true}});
 if(!model)await db.platformConfig.create({data:{namespace:'model-routing',key:'a1-platform-model-policy',version:1,updatedByAdminId:'fence-test-admin',valueJson:JSON.stringify({enabled:true,model:'deepseek-chat',rateVersion:'v1',rateSource:'operator',inputMicrofenPerMillion:10,outputMicrofenPerMillion:20,promptValidatorId:'bound-v1',contextSource:'operator',validUntil:'2099-01-01T00:00:00.000Z',maxCostMicrofen:100000,maxRequests:8,maxPromptTokens:40000,maxCompletionTokens:4000})}});
 const execution=await db.platformConfig.findFirst({where:{namespace:'a1-execution',key:'docker-policy'},select:{id:true}});
 if(!execution)await db.platformConfig.create({data:{namespace:'a1-execution',key:'docker-policy',version:1,updatedByAdminId:'fence-test-admin',valueJson:JSON.stringify({schema:1,executorSelector:'a1-broker-docker-v1',policyVersion:'a1-docker-policy-candidate-v1',outputPolicyVersion:'a1-output-policy-candidate-v1',image:`fixture.invalid/a1@sha256:${'a'.repeat(64)}`,resources:{total_memory_mib:1024,controller_memory_mib:128,payload_memory_mib:896,total_cpu_millis:2000,controller_cpu_millis:100,payload_cpu_millis:1900,cumulative_cpu_millis:60000,pids:64,scratch_mib:64,wall_seconds:30}})}});}
async function seed(){const n=++seq,userId=`approve-fence-${n}`;await db.user.create({data:{id:userId,nickname:userId,orgName:'test',phone:`135${String(n).padStart(8,'0')}`,wallet:{create:{availableFen:50000,frozenFen:0}}}});
 const project=await db.project.create({data:{userId,name:'test'}});const token=await createSession(userId);
 // The create route binds a funding origin through a trigger that needs an
 // active epoch for this user/project (synthetic, owned test DB only).
 const {insertRuntimeFundingEpoch}=await import('./fixtures/runtime-schema-setup');await insertRuntimeFundingEpoch(db,{userId,projectId:project.id});
 await seedRuntimePolicies();
 // These cases are about the window between sealing a spec and dispatching it.
 // The HTTP route closes that window itself (submit dispatches), so the fixture
 // seals the same spec through the same two library calls the route makes and
 // stops before the dispatch. No product surface is involved: `submitRunSpec`
 // only writes the run and its revision 1.
 const {resolvePlanSpec}=await import('../src/lib/hpc/jobs');
 const {submitRunSpec}=await import('../src/lib/agent/runtime/submit-run');
 const {a1GateMode}=await import('../src/lib/agent/a1/gate-mode');
 const spec=await resolvePlanSpec({userId,projectId:project.id,pipelineId:'biomni-v1',params:{inputFileIds:[],execution:'a1'},cpus:2,memMb:1024,timeSec:30});
 const sealed=await submitRunSpec({userId,projectId:project.id,conversationId:null,spec,idempotencyKey:`approval-fence-test-${n}`,fundingScope:a1GateMode()==='biomni'?'usage':'epoch'});
 assert.equal(sealed.run.status,'waiting_for_approval');
 const body={run:{id:sealed.run.id,inputHash:sealed.inputHash},planRevision:{budget:sealed.budget}};const request=()=>new Request('http://localhost/approve',{method:'POST',headers:{'x-auth-token':token,'content-type':'application/json'},body:JSON.stringify({inputHash:body.run.inputHash,budget:body.planRevision.budget})});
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
