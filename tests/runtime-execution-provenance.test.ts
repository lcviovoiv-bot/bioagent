import { CLOSING_SEAL_DDL,CLOSING_SEAL_TRIGGERS } from "../src/lib/agent/runtime/a1-closing-seal-schema";
import { installPrestartFenceFixture } from './fixtures/prestart-fence-setup';
import {test} from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';
import {PROVENANCE_DDL,PROVENANCE_TRIGGERS,insertNewRunProvenance,markRuntimeStarted,assertStartedRecovery} from '../src/lib/agent/runtime/runtime-execution-provenance';
import {CLOSE_EVIDENCE_DDL,CLOSE_INTENT_DDL,CLOSE_INDEX_DDLS} from '../src/lib/agent/runtime/runtime-billing-close-intent';import type {GrantSql} from '../src/lib/agent/runtime/a1-execution-grant-store';
const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite') as {DatabaseSync:new(path:string)=>any};
function fixture(){const dir=mkdtempSync(join(tmpdir(),'provenance-')),path=join(dir,'db.sqlite'),db=new DatabaseSync(path),other=new DatabaseSync(path);
 db.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,cancelRequestedAt INTEGER,workerLeaseToken TEXT,workerLeaseUntil INTEGER,billingJobId TEXT);
 CREATE TABLE Job(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,adapter TEXT,externalId TEXT); CREATE TABLE TaskBill(id TEXT PRIMARY KEY,userId TEXT,jobId TEXT,status TEXT);
 INSERT INTO AgentRun VALUES('r','u','p','running',NULL,'lease',9000,'j');INSERT INTO Job VALUES('j','u','p','agent-runtime','agent-runtime:r');INSERT INTO TaskBill VALUES('b','u','j','running');`);
 for(const ddl of [PROVENANCE_DDL,...PROVENANCE_TRIGGERS,CLOSE_EVIDENCE_DDL,CLOSE_INTENT_DDL,...CLOSE_INDEX_DDLS])db.exec(ddl);
 installPrestartFenceFixture(db as never);
 const adapter=(conn:any)=>{const sql:GrantSql={execute:async(q,...v)=>Number(conn.prepare(q).run(...v).changes),query:async<T>(q:string,...v:(string|number|null)[])=>conn.prepare(q).all(...v) as T[]};return async<T>(fn:(tx:GrantSql)=>Promise<T>)=>{for(let i=0;;i++){try{conn.exec('BEGIN IMMEDIATE');break;}catch(e){if(i>100||!String(e).includes('locked'))throw e;await new Promise(r=>setTimeout(r,1));}}try{const v=await fn(sql);conn.exec('COMMIT');return v;}catch(e){conn.exec('ROLLBACK');throw e;}};};
 return {db,other,a:adapter(db),b:adapter(other),close:()=>{other.close();db.close();rmSync(dir,{recursive:true,force:true});}};}
test('sticky provenance forbids deletion, replacement, identity changes and backwards state',async()=>{const f=fixture();try{
 await f.a(tx=>insertNewRunProvenance(tx,{id:'r',userId:'u',projectId:'p'}));await f.a(tx=>markRuntimeStarted(tx,'r','lease',1000));
 for(const sql of ["DELETE FROM RuntimeExecutionProvenance", "UPDATE RuntimeExecutionProvenance SET state='pristine'", "UPDATE RuntimeExecutionProvenance SET userId='other'", "INSERT OR REPLACE INTO RuntimeExecutionProvenance VALUES('r','u','p','dispatch-provenance-v1','pristine')"])assert.throws(()=>f.db.exec(sql));
 assert.equal(f.db.prepare('SELECT state FROM RuntimeExecutionProvenance').get().state,'started');
 }finally{f.close();}});
test('invalid lease, cancellation, missing marker/schema and recovery never invent started',async()=>{for(const cause of ['wrong','expired','cancelled','missing','schema'] as const){const f=fixture();try{
 if(cause!=='missing')await f.a(tx=>insertNewRunProvenance(tx,{id:'r',userId:'u',projectId:'p'}));
 if(cause==='expired')f.db.exec('UPDATE AgentRun SET workerLeaseUntil=1000');if(cause==='cancelled')f.db.exec('UPDATE AgentRun SET cancelRequestedAt=1');if(cause==='schema')f.db.exec('DROP TRIGGER RuntimeExecutionProvenance_no_delete');
 await assert.rejects(f.a(tx=>markRuntimeStarted(tx,'r',cause==='wrong'?'wrong':'lease',1000)));
 if(cause!=='missing')assert.equal(f.db.prepare('SELECT state FROM RuntimeExecutionProvenance').get().state,'pristine');
 f.db.exec("UPDATE AgentRun SET status='execution_unknown'");await assert.rejects(f.a(tx=>assertStartedRecovery(tx,'r')));
 }finally{f.close();}}});
test('two concurrent SQLite connections serialize fence and start in either order',async()=>{for(const startFirst of [true,false]){const f=fixture();try{
 await f.a(tx=>insertNewRunProvenance(tx,{id:'r',userId:'u',projectId:'p'}));
 const insertFence=(tx:GrantSql)=>tx.execute("INSERT INTO RuntimeBillingCloseIntent VALUES (?,?,?,?,?,?,?,?,?,?,?)",'r','j','b','local','','settle',0,'synthetic','a'.repeat(64),'b'.repeat(64),'prepared');
 let unlock!:()=>void,started!:()=>void;const gate=new Promise<void>(r=>{unlock=r;}),ready=new Promise<void>(r=>{started=r;});
 const first=f.a(async tx=>{if(startFirst)await markRuntimeStarted(tx,'r','lease',1000);else await insertFence(tx);started();await gate;});
 await ready;
 const second=f.b(async tx=>{if(startFirst){const [marker]=await tx.query<{state:string}>("SELECT state FROM RuntimeExecutionProvenance WHERE runId=?",'r');assert.equal(marker.state,'started');}else await markRuntimeStarted(tx,'r','lease',1000);});
 setTimeout(unlock,20);
 if(startFirst){await Promise.all([first,second]);assert.equal(f.db.prepare('SELECT state FROM RuntimeExecutionProvenance').get().state,'started');}
 else {const results=await Promise.allSettled([first,second]);assert.equal(results[0].status,'fulfilled');assert.equal(results[1].status,'rejected');assert.match(String((results[1] as PromiseRejectedResult).reason),/runtime_close_fenced/);assert.equal(f.db.prepare('SELECT state FROM RuntimeExecutionProvenance').get().state,'pristine');}
 }finally{f.close();}}});
import {EXECUTION_GRANT_SQLITE_DDL,ExecutionGrantStore} from '../src/lib/agent/runtime/a1-execution-grant-store';
import type {ApprovedContent} from '../src/lib/agent/runtime/a1-approved-content';
test('first grant claim atomically marks started; denied claim cannot mark',async()=>{const f=fixture();try{
 f.db.exec(`ALTER TABLE AgentRun ADD COLUMN approvedPlanRevisionId TEXT;UPDATE AgentRun SET approvedPlanRevisionId='v';
 CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,status TEXT,approvedByUserId TEXT,approvedAt INTEGER,planJson TEXT,budgetJson TEXT,inputHash TEXT,revision INTEGER);
 INSERT INTO AgentPlanRevision VALUES('v','r','approved','u',1,'{}','{}','${'a'.repeat(64)}',1);`);f.db.exec(EXECUTION_GRANT_SQLITE_DDL); f.db.exec(CLOSING_SEAL_DDL); for(const sql of CLOSING_SEAL_TRIGGERS) f.db.exec(sql);
 await f.a(tx=>insertNewRunProvenance(tx,{id:'r',userId:'u',projectId:'p'}));
 const sha='a'.repeat(64);const m:ApprovedContent={schema:1,runId:'r',revisionId:'v',userId:'u',projectId:'p',revision:1,inputHash:sha,planDigest:sha,budgetDigest:sha,modelPolicyDigest:sha,executionPolicyDigest:sha,imageDigest:`sha256:${sha}`,inputs:[],outputs:['out']};
 const store=new ExecutionGrantStore({transaction:f.a},async()=>m,()=>1000),binding={runId:'r',revisionId:'v',userId:'u',projectId:'p'},holder={executionId:'e',instance:'i',startNonce:'n',epoch:1};
 const g=await store.issueForDispatch(binding,'lease');await assert.rejects(store.claim(binding,holder,g.dispatchId,'b'.repeat(64),500),/digest_mismatch/);assert.equal(f.db.prepare('SELECT state FROM RuntimeExecutionProvenance').get().state,'pristine');
 assert.equal((await store.claim(binding,holder,g.dispatchId,g.approvedContentDigest,500)).action,'start');assert.equal(f.db.prepare('SELECT state FROM RuntimeExecutionProvenance').get().state,'started');
 }finally{f.close();}});
import {execFileSync} from 'node:child_process';import {resolve} from 'node:path';
test('new run creation writes provenance in same transaction; idempotent legacy run never receives a marker',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'provenance-route-')),path=join(dir,'db.sqlite');const raw=new DatabaseSync(path);raw.close();const url=`file:${path.replaceAll('\\','/')}`;process.env.DATABASE_URL=url;process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE='1';
 execFileSync(process.execPath,[resolve('node_modules/prisma/build/index.js'),'db','push','--skip-generate'],{env:process.env,stdio:'pipe'});
 const {prisma}=await import('../src/lib/db');try{
  // `db push` cannot express the CHECK constraints/triggers the funding and
  // close readiness checks re-read from sqlite_master; install the reviewed DDL.
  {const migrated=new DatabaseSync(path);try{const {installCanonicalRuntimeSchema}=await import('./fixtures/runtime-schema-setup');installCanonicalRuntimeSchema(migrated);}finally{migrated.close();}}
  const user='route-provenance-user';await prisma.user.create({data:{id:user,nickname:user,orgName:'test',phone:'13588887777'}});const project=await prisma.project.create({data:{userId:user,name:'test'}});
  const {setFundingFixtureResolverForTests}=await import('../src/lib/agent/runtime/runtime-funding-context');const {runtimeFixtureVerifier,insertRuntimeFundingEpoch}=await import('./fixtures/runtime-schema-setup');setFundingFixtureResolverForTests(async identity=>({epochId:'fixture-'+identity.userId,options:{testOnlyVerifier:runtimeFixtureVerifier}}));await insertRuntimeFundingEpoch(prisma,{userId:user,projectId:project.id});
  // The plan layer is retired (S4): RunSpec is sealed in AgentPlanRevision.planJson.
  const plan={id:`rs_${crypto.randomUUID().replace(/-/g,'')}`,userId:user,projectId:project.id,pipelineId:'biogenius-v1',paramsJson:'{"inputFileIds":[]}',cpus:2,memMb:1024,timeSec:30,sampleCount:1};
  const {createUserSession}=await import('../src/lib/auth');const {POST}=await import('../src/app/api/runs/route');const token=await createUserSession(user);
  const request=(key:string)=>new Request('http://localhost/api/runs',{method:'POST',headers:{'x-auth-token':token,'content-type':'application/json'},body:JSON.stringify({pipelineId:plan.pipelineId,cpus:plan.cpus,memMb:plan.memMb,timeSec:plan.timeSec,params:{...JSON.parse(plan.paramsJson),execution:'a1'},idempotencyKey:key})});
  const result=await POST(request('new-provenance-idem'));assert.equal(result.status,201,await result.clone().text());const created=await result.json() as {run:{id:string}};
  const rows=await prisma.$queryRawUnsafe<{state:string}[]>('SELECT state FROM RuntimeExecutionProvenance WHERE runId=?',created.run.id);assert.equal(rows[0].state,'pristine');
  await prisma.agentRun.create({data:{id:'legacy',userId:user,projectId:project.id,status:'waiting_for_approval',engineVersion:'legacy',idempotencyKey:'legacy-provenance-idem',inputHash:'a'}});
  const replay=await POST(request('legacy-provenance-idem'));assert.equal(replay.status,200);assert.equal((await replay.json()).idempotentReplay,true);
  const legacy=await prisma.$queryRawUnsafe<{n:bigint}[]>('SELECT count(*) AS n FROM RuntimeExecutionProvenance WHERE runId=?','legacy');assert.equal(Number(legacy[0].n),0);
  // Exercise the real worker with a legacy queued row: the injected executor
  // cannot run, and no provenance is manufactured.
  for(const table of ["RuntimeBillingCloseIntent","RuntimeBillingCloseEvidence"]) await prisma.$executeRawUnsafe(`DROP TABLE ${table}`);
  for(const ddl of [CLOSE_EVIDENCE_DDL,CLOSE_INTENT_DDL,...CLOSE_INDEX_DDLS]) await prisma.$executeRawUnsafe(ddl);
  await prisma.job.create({data:{id:'legacy-job',userId:user,projectId:project.id,pipelineId:'test',adapter:'agent-runtime',externalId:'agent-runtime:legacy-worker',status:'queued',cpus:1,memMb:1,timeSec:1,bill:{create:{userId:user,estimateFen:10,frozenFen:10}}}});
  await prisma.agentRun.create({data:{id:'legacy-worker',userId:user,projectId:project.id,status:'queued',engineVersion:'legacy',idempotencyKey:'legacy-worker-idem',inputHash:'a',billingJobId:'legacy-job'}});
  const {workOneAgentRun}=await import('../services/biomni-worker/worker');let calls=0;
  await workOneAgentRun((async()=>{calls++;throw Error('executor must not run');}) as Parameters<typeof workOneAgentRun>[0]);
  assert.equal(calls,0);const missing=await prisma.$queryRawUnsafe<{n:bigint}[]>('SELECT count(*) AS n FROM RuntimeExecutionProvenance WHERE runId=?','legacy-worker');assert.equal(Number(missing[0].n),0);
  await prisma.$executeRawUnsafe('DROP TRIGGER RuntimeExecutionProvenance_no_delete');
  await assert.rejects(POST(request('new-missing-provenance-schema')),/provenance_schema_not_ready/);
  assert.equal(await prisma.agentRun.count({where:{userId:user,idempotencyKey:'new-missing-provenance-schema'}}),0);
  const legacyReplay=await POST(request('legacy-provenance-idem'));assert.equal(legacyReplay.status,200);
  const after=await prisma.$queryRawUnsafe<{n:bigint}[]>('SELECT count(*) AS n FROM RuntimeExecutionProvenance WHERE runId=?','legacy');assert.equal(Number(after[0].n),0);
 }finally{await prisma.$disconnect();rmSync(dir,{recursive:true,force:true});}
});
