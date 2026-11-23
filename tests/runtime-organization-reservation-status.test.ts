import {test,before,after} from 'node:test';import assert from 'node:assert/strict';import {mkdtempSync,rmSync,readFileSync} from 'node:fs';import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {execFileSync} from 'node:child_process';import type {PrismaClient} from '@prisma/client';
const dir=mkdtempSync(join(tmpdir(),'reserve-status-')),path=join(dir,'owned.sqlite');process.env.DATABASE_URL=`file:${path.replaceAll('\\','/')}`;process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE='1';
let db:PrismaClient,usage:typeof import('../src/lib/organizations/usage');
before(async()=>{const {DatabaseSync}=await import('node:sqlite');const raw=new DatabaseSync(path);raw.close();execFileSync(process.execPath,[resolve('node_modules/prisma/build/index.js'),'db','push','--skip-generate'],{env:process.env,stdio:'pipe'});
 // Reservation triggers first, then the canonical runtime DDL: `db push` cannot
 // express the funding epoch/origin CHECKs and triggers, and a new runtime
 // reservation re-reads the funding epoch through those tables.
 {const sql=readFileSync(resolve('prisma/sql/20261023_organization_reservation_resources.sql'),'utf8');const fixture=new DatabaseSync(path);try{fixture.exec(sql.slice(sql.indexOf('CREATE TRIGGER')));}finally{fixture.close();}}
 {const {installCanonicalRuntimeSchema}=await import('./fixtures/runtime-schema-setup');const fixture=new DatabaseSync(path);try{installCanonicalRuntimeSchema(fixture);}finally{fixture.close();}}
 {const {setFundingFixtureResolverForTests}=await import('../src/lib/agent/runtime/runtime-funding-context');const {runtimeFixtureVerifier}=await import('./fixtures/runtime-schema-setup');setFundingFixtureResolverForTests(async identity=>({epochId:'fixture-'+identity.userId,options:{testOnlyVerifier:runtimeFixtureVerifier}}));}
 db=(await import('../src/lib/db')).prisma;usage=await import('../src/lib/organizations/usage');});
after(async()=>{if(db)await db.$disconnect();rmSync(dir,{recursive:true,force:true});});
let seq=0;
async function seed(status='approving',runtime=true){const n=++seq,user=`reservation-user-${n}`,org=`reservation-org-${n}`,runId=`reservation-run-${n}`,jobId=`ar_${runId}`;
 await db.user.create({data:{id:user,nickname:user,orgName:'t',phone:`133${String(n).padStart(8,'0')}`,wallet:{create:{availableFen:500,frozenFen:0}}}});const p=await db.project.create({data:{userId:user,name:'p'}});await db.organization.create({data:{id:org,name:org,slug:org,ownerUserId:user}});await db.organizationMember.create({data:{organizationId:org,userId:user,role:'owner'}});await db.organizationEntitlement.create({data:{organizationId:org,dailyLimitFen:1000,maxConcurrent:4}});
 if(runtime){
  // Real lifecycle order: the run is sealed while still waiting for approval,
  // the origin binds then, and only afterwards does the job exist and the run
  // reach its asserted status. The origin trigger enforces exactly that.
  await db.agentRun.create({data:{id:runId,userId:user,projectId:p.id,status:'waiting_for_approval',engineVersion:'test',idempotencyKey:runId,inputHash:'a'}});
  const {insertRuntimeFundingEpoch,insertRuntimeFundingOrigin}=await import('./fixtures/runtime-schema-setup');
  await insertRuntimeFundingEpoch(db,{userId:user,projectId:p.id});
  await insertRuntimeFundingOrigin(db,{runId,userId:user,projectId:p.id,epochId:`fixture-${user}`});
  await db.job.create({data:{id:jobId,userId:user,projectId:p.id,pipelineId:'test',adapter:'agent-runtime',externalId:`agent-runtime:${runId}`,workflowMetaJson:JSON.stringify({billingAuthority:'local',agentRuntimeRunId:runId}),cpus:1,memMb:512,timeSec:1}});
  await db.agentRun.update({where:{id:runId},data:{status,billingJobId:jobId}});
 }else await db.job.create({data:{id:jobId,userId:user,projectId:p.id,pipelineId:'test',adapter:'mock',externalId:'',workflowMetaJson:'{}',cpus:1,memMb:512,timeSec:1}});
 return {user,org,jobId,runId,input:{organizationId:org,userId:user,jobId,estimateFen:100,cpus:1,memMb:512}};}
test('cancelled runtime must not establish its first quota reservation',async()=>{const f=await seed('cancelled');await assert.rejects(usage.reserveOrganizationUsage(f.input,db),/runtime_reservation_not_approving/);assert.equal(await db.organizationUsageReservation.count({where:{jobId:f.jobId}}),0);assert.equal(await db.organizationUsageWindow.count({where:{organizationId:f.org}}),0);});
test('only unstarted, uncancelled approving runtime may first reserve',async()=>{for(const status of ['queued','running','cancelled','execution_unknown','funding_unknown']){const f=await seed(status);await assert.rejects(usage.reserveOrganizationUsage(f.input,db),/runtime_reservation_not_approving/);assert.equal(await db.organizationUsageReservation.count({where:{jobId:f.jobId}}),0);}for(const field of ['cancelRequestedAt','startedAt'] as const){const f=await seed();await db.agentRun.update({where:{id:f.runId},data:{[field]:new Date()}});await assert.rejects(usage.reserveOrganizationUsage(f.input,db),/runtime_reservation_not_approving/);}});
test('approving first reserve and existing reservation replay retain normal behavior',async()=>{const f=await seed();const first=await usage.reserveOrganizationUsage(f.input,db);await db.agentRun.update({where:{id:f.runId},data:{status:'queued'}});const replay=await usage.reserveOrganizationUsage(f.input,db);assert.equal(replay.id,first.id);const row=await db.organizationUsageWindow.findFirstOrThrow({where:{organizationId:f.org}});assert.equal(row.reservedFen,100);assert.equal(row.activeCount,1);});
test('reserve then cancel before freeze leaves quota held for safe reconciliation',async()=>{const f=await seed();await usage.reserveOrganizationUsage(f.input,db);
 await db.agentRun.update({where:{id:f.runId},data:{status:'cancelling',cancelRequestedAt:new Date()}});
 const {freezeForJob}=await import('../src/lib/billing/wallet');await assert.rejects(freezeForJob({userId:f.user,jobId:f.jobId,pipelinePriceFen:100,cpus:1,timeSec:0,tokenEstimateFen:0}),/runtime_funding_not_approving/);
 assert.equal(await db.taskBill.count({where:{jobId:f.jobId}}),0);await assert.rejects(usage.closeOrganizationUsage(f.jobId,0,db));
 const reservation=await db.organizationUsageReservation.findUniqueOrThrow({where:{jobId:f.jobId}}),window=await db.organizationUsageWindow.findFirstOrThrow({where:{organizationId:f.org}});assert.equal(reservation.status,'reserved');assert.equal(window.reservedFen,100);assert.equal(window.activeCount,1);
});
test('first reserve with existing legitimate bill still requires approving',async()=>{const f=await seed();await db.taskBill.create({data:{userId:f.user,jobId:f.jobId,estimateFen:100,frozenFen:100}});const a=await usage.reserveOrganizationUsage(f.input,db);assert.equal(a.status,'reserved');const other=await seed('queued');await db.taskBill.create({data:{userId:other.user,jobId:other.jobId,estimateFen:100,frozenFen:100}});await assert.rejects(usage.reserveOrganizationUsage(other.input,db),/runtime_reservation_not_approving/);});
test('ordinary jobs still reserve without runtime close schema',async()=>{const f=await seed('unused',false);await db.$executeRawUnsafe('DROP TABLE RuntimeBillingCloseIntent');await db.$executeRawUnsafe('DROP TABLE RuntimeBillingCloseEvidence');const row=await usage.reserveOrganizationUsage(f.input,db);assert.equal(row.status,'reserved');});
