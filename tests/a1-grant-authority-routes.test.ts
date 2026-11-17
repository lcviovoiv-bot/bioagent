import { installPrestartFenceFixture } from "./fixtures/prestart-fence-setup";
import { fundingEpochDigest, insertNewFundingOrigin, recordFundingDecision, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
import { estimateFrozenFen } from "../src/lib/money";
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { signExecutionTicket, type ExecutionTicket } from "../src/lib/agent/runtime/a1-execution-ticket";
import { closeGrantSql } from "../src/lib/agent/runtime/runtime-billing-close-guard";
import type { Holder } from "../src/lib/agent/runtime/a1-execution-grant-store";

const root=mkdtempSync(join(tmpdir(),"bioagent-grant-routes-")),dbFile=join(root,"owned.sqlite");
const originalFixtureFlag=process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE;
process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE="1";
const fixtureVerifier:FundingEpochVerifier=async claim=>({authorized:true,epochId:claim.epochId,protocol:claim.protocol,authority:claim.authority,scopeJson:claim.scopeJson,evidenceDigest:claim.evidenceDigest});
const originalUrl=process.env.DATABASE_URL;process.env.DATABASE_URL=`file:${dbFile.replaceAll("\\","/")}`;
let prisma:typeof import("../src/lib/db").prisma;
let authority:typeof import("../src/lib/agent/runtime/a1-grant-authority");
let model:typeof import("../src/lib/agent/runtime/a1-model-policy");
let policy:typeof import("../src/lib/agent/runtime/a1-execution-policy-snapshot");
let hashRunSpec:typeof import("../src/lib/agent/runtime/run-spec").hashRunSpecRecords;
let claim:typeof import("../src/app/api/internal/a1/grants/[dispatchId]/claim/route").POST;
let closingSeal:typeof claim,modelRegister:typeof claim,modelBootstrap:typeof claim,renew:typeof claim,status:typeof claim,bootstrap:typeof claim,admit:typeof claim,report:typeof claim,execAdmit:typeof claim,execReport:typeof claim;
const key=generateKeyPairSync("ec",{namedCurve:"prime256v1"}),pub=key.publicKey.export({type:"spki",format:"pem"}).toString(),priv=key.privateKey.export({type:"pkcs8",format:"pem"}).toString();
const sha=(s:string)=>createHash("sha256").update(s).digest("hex"),outcomeFingerprint="e".repeat(64);
const modelConfig={enabled:true,model:"test-model",rateVersion:"v1",rateSource:"synthetic-test",inputMicrofenPerMillion:1,outputMicrofenPerMillion:1,promptValidatorId:"validator1",contextSource:"synthetic-test",validUntil:"2099-01-01T00:00:00.000Z",maxCostMicrofen:2,maxRequests:1,maxPromptTokens:1,maxCompletionTokens:1};
const dockerConfig={schema:1,executorSelector:"a1-broker-docker-v1",policyVersion:"a1-docker-policy-candidate-v1",outputPolicyVersion:"a1-output-policy-candidate-v1",image:`fixture.invalid/image@sha256:${"a".repeat(64)}`,resources:{total_memory_mib:256,controller_memory_mib:32,payload_memory_mib:224,total_cpu_millis:1000,controller_cpu_millis:100,payload_cpu_millis:900,cumulative_cpu_millis:10000,pids:64,scratch_mib:64,wall_seconds:10}};
before(async()=>{
 const {DatabaseSync}=await import("node:sqlite");new DatabaseSync(dbFile).close();
 execFileSync(process.execPath,[resolve("node_modules/prisma/build/index.js"),"db","push","--skip-generate"],{env:process.env,stdio:"pipe"});
 const db=new DatabaseSync(dbFile);try{
 db.exec("BEGIN IMMEDIATE");
 for(const table of ["AgentExecutionGrant","RuntimeExecutionProvenance","RuntimeBillingCloseEvidence","RuntimeBillingCloseIntent","RuntimeFundingDecision","RuntimeFundingOrigin","RuntimeFundingEpoch","RuntimePrestartFailureFence"]){assert.equal(Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n),0);db.exec(`DROP TABLE ${table}`);}
 for(const file of ["20261102_a1_execution_grant.sql","20261102_a1_closing_seal.sql","20261102_runtime_execution_provenance.sql","20261102_runtime_billing_close_intent.sql","20261102_runtime_execution_outcome.sql","20261102_a1_runtime_principal.sql","20261102_a1_guardian_bootstrap.sql","20261102_a1_effect_admission.sql","20261102_a1_started_effect.sql","20261102_a1_exec_admission.sql","20261102_a1_model_registration.sql","20261102_runtime_funding_origin.sql"])db.exec(readFileSync(resolve("prisma/sql",file),"utf8"));
 installPrestartFenceFixture(db);
 db.exec("COMMIT");}finally{db.close();}
 setFundingFixtureResolverForTests(async identity=>({epochId:`fixture-${identity.userId}`,options:{testOnlyVerifier:fixtureVerifier}}));
 ({prisma}=await import("../src/lib/db"));authority=await import("../src/lib/agent/runtime/a1-grant-authority");model=await import("../src/lib/agent/runtime/a1-model-policy");policy=await import("../src/lib/agent/runtime/a1-execution-policy-snapshot");({hashRunSpecRecords:hashRunSpec}=await import("../src/lib/agent/runtime/run-spec"));
 ({POST:closingSeal}=await import("../src/app/api/internal/a1/grants/[dispatchId]/closing-seal/route"));
 ({POST:execAdmit}=await import("../src/app/api/internal/a1/grants/[dispatchId]/exec-admit/route"));({POST:execReport}=await import("../src/app/api/internal/a1/grants/[dispatchId]/exec-report/route"));
 ({POST:admit}=await import("../src/app/api/internal/a1/grants/[dispatchId]/effect-admit/route"));({POST:report}=await import("../src/app/api/internal/a1/grants/[dispatchId]/fence-report/route"));
 ({POST:modelRegister}=await import("../src/app/api/internal/a1/grants/[dispatchId]/model-register/route"));
 ({POST:modelBootstrap}=await import("../src/app/api/internal/a1/grants/[dispatchId]/model-bootstrap/route"));
 ({POST:bootstrap}=await import("../src/app/api/internal/a1/grants/[dispatchId]/bootstrap/route"));
 ({POST:claim}=await import("../src/app/api/internal/a1/grants/[dispatchId]/claim/route"));({POST:renew}=await import("../src/app/api/internal/a1/grants/[dispatchId]/renew/route"));({POST:status}=await import("../src/app/api/internal/a1/grants/[dispatchId]/status/route"));
 await prisma.platformConfig.createMany({data:[{namespace:"model-routing",key:"a1-platform-model-policy",version:1,valueJson:JSON.stringify(modelConfig),updatedByAdminId:"synthetic-test"},{namespace:"a1-execution",key:"docker-policy",version:1,valueJson:JSON.stringify(dockerConfig),updatedByAdminId:"synthetic-test"}]});
 await prisma.$executeRawUnsafe("INSERT INTO A1ExecutionTicketKey VALUES(?,?,?,?,?,?,?)","synthetic-control-key",pub,"bioagent-control","a1-worker","active",0,Date.parse("2099-01-01"));
});
after(async()=>{setFundingFixtureResolverForTests(undefined);if(originalFixtureFlag===undefined)delete process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE;else process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE=originalFixtureFlag;await prisma?.$disconnect();rmSync(root,{recursive:true,force:true});if(originalUrl===undefined)delete process.env.DATABASE_URL;else process.env.DATABASE_URL=originalUrl;});
async function seed(){
 const userId=randomUUID(),projectId=randomUUID(),runId=randomUUID(),revisionId=randomUUID(),principalId=randomUUID(),nodeLease=randomBytes(32).toString("hex"),bearer=randomBytes(32).toString("base64url");
 const instance=`instance-${principalId}`,deploymentId="isolated-test-deployment",signerId="synthetic-executor",kid="synthetic-outcome-key";
 await prisma.user.create({data:{id:userId,nickname:"grant fixture",orgName:"test",phone:`fixture-${userId}`,wallet:{create:{availableFen:1000,frozenFen:0}}}});await prisma.project.create({data:{id:projectId,userId,name:"owned fixture"}});
 const params={execution:"a1",inputFileIds:[],outputFiles:[]};
 const plan={id:`rs_${randomUUID().replaceAll("-","")}`,userId,projectId,pipelineId:"biogenius-v1",paramsJson:JSON.stringify(params),cpus:1,memMb:256,timeSec:10,sampleCount:1};
 const spec={specId:plan.id,projectId,pipelineId:plan.pipelineId,params,cpus:1,memMb:256,timeSec:10,sampleCount:1};
 const inputHash=hashRunSpec(spec,[]),binding={runId,revisionId,userId,projectId,revision:1,inputHash};
 const planJson=JSON.stringify({specId:plan.id,pipelineId:plan.pipelineId,params,cpus:1,memMb:256,timeSec:10,sampleCount:1}),budgetJson=JSON.stringify({cpuSeconds:10,memoryMb:256,maxToolCalls:2,maxCostFen:100});
 await prisma.agentPlanRevision.create({data:{id:revisionId,runId,revision:1,status:"approved",approvedByUserId:userId,approvedAt:new Date(),inputHash,planJson,budgetJson}});
 const epochId=`fixture-${userId}`,scopeJson=JSON.stringify({projectId,userId,version:1}),evidenceJson=JSON.stringify({deploymentId:"synthetic-grant-route",inFlightReconciled:true,oldEntrypointsDisabled:true,verificationRecordId:"synthetic-grant-route"});
 const epoch={epochId,protocol:"local-funding-origin-v1" as const,authority:"local" as const,scopeJson,evidenceJson};
 await prisma.$executeRawUnsafe("INSERT INTO RuntimeFundingEpoch VALUES(?,?,?,?,?,?,?)",epochId,epoch.protocol,epoch.authority,scopeJson,evidenceJson,fundingEpochDigest(epoch),"active");
 await prisma.$transaction(async tx=>{
 await tx.agentRun.create({data:{id:runId,userId,projectId,status:"waiting_for_approval",engineVersion:"synthetic-grant-test",idempotencyKey:runId,inputHash,approvedPlanRevisionId:revisionId,budgetJson}});
 await insertNewFundingOrigin(closeGrantSql(tx),{runId,jobId:`ar_${runId}`,userId,projectId,epochId},{testOnlyVerifier:fixtureVerifier});
 await tx.$executeRawUnsafe("INSERT INTO RuntimeExecutionProvenance VALUES(?,?,?,'dispatch-provenance-v1','pristine')",runId,userId,projectId);
 await tx.agentRun.update({where:{id:runId},data:{status:"approving"}});
 });
 await prisma.$transaction(async tx=>{
 await model.freezeA1ModelPolicy(tx,binding);const snapshot=await policy.freezeExecutionPolicySnapshot(closeGrantSql(tx),{...binding,planJson,budgetJson},model.verifyA1ModelPolicy);
 await tx.agentRunEvent.create({data:{runId,seq:1,type:"approval_evidence",payloadJson:JSON.stringify({revision:1,inputHash,approvedByUserId:userId,stagedInputs:{schema:1,runId,revision:1,inputHash,ownerId:userId,projectId,inputs:[]},executionPolicy:snapshot})}});
 });
 const jobId=`ar_${runId}`,billId=`bill_${runId}`;
 await prisma.job.create({data:{id:jobId,userId,projectId,pipelineId:plan.pipelineId,adapter:"agent-runtime",externalId:`agent-runtime:${runId}`,status:"running",workflowMetaJson:JSON.stringify({agentRuntimeRunId:runId,billingAuthority:"local"}),cpus:1,memMb:256,timeSec:10}});
 await prisma.$transaction(async tx=>{
 await tx.agentRun.update({where:{id:runId},data:{billingJobId:jobId}});
 await tx.taskBill.create({data:{id:billId,userId,jobId,estimateFen:100,frozenFen:100,status:"running",billingAuthority:"local"}});
 await tx.userWallet.update({where:{userId},data:{availableFen:900,frozenFen:100}});
 const ledger=await tx.walletLedger.create({data:{userId,billId,kind:"freeze",amountFen:100,availableAfterFen:900,frozenAfterFen:100}});
 await recordFundingDecision(closeGrantSql(tx),runId,{kind:"local_freeze",billId,freezeLedgerId:ledger.id,amountFen:100,request:{pipelinePriceFen:100-estimateFrozenFen({pipelinePriceFen:0,cpus:1,timeSec:10}),cpus:1,timeSec:10}},{testOnlyVerifier:fixtureVerifier});
 });
 await prisma.agentRun.update({where:{id:runId},data:{status:"running",billingJobId:jobId,workerLeaseToken:nodeLease,workerLeaseUntil:new Date(Date.now()+180000)}});
 await prisma.$executeRawUnsafe("INSERT INTO A1RuntimePrincipal VALUES(?,?,?,?,?,?,?,?)",principalId,sha(bearer),instance,deploymentId,signerId,kid,outcomeFingerprint,"active");
 await prisma.platformConfig.upsert({where:{namespace_key:{namespace:"a1-guardian-model",key:deploymentId}},update:{},create:{namespace:"a1-guardian-model",key:deploymentId,version:1,updatedByAdminId:"synthetic-test",valueJson:JSON.stringify({schema:1,status:"active",ledgerSchemaId:"model-ledger-guardian-v1",ledgerInstanceId:sha("ledger"+deploymentId),contextRegistryDigest:sha("context"+deploymentId),providerProfileDigest:sha("profile"+deploymentId)})}});
 // Real resolver and frozen approval/model records; only dispatch producer authority below is a synthetic fixture.
 const grant=await authority.withPrismaGrantAuthority(async(tx,store)=>{await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",runId);await authority.assertRuntimeGrantFunded(tx,runId);return store.issueForDispatch(binding,nodeLease);});
 const holder:Holder={executionId:randomUUID(),instance,startNonce:randomUUID(),epoch:1},requestDigest=sha(`synthetic-effect-${runId}`);
 await prisma.$executeRawUnsafe("INSERT INTO RuntimeExecutionOutcomeDispatchBinding VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",runId,revisionId,grant.dispatchId,1,userId,projectId,grant.approvedContentDigest,requestDigest,deploymentId,signerId,kid,outcomeFingerprint,holder.executionId,holder.instance,holder.startNonce,holder.epoch);
 const now=Date.now(),ticketPayload:ExecutionTicket={version:2,action:"execute",issuer:"bioagent-control",audience:"a1-worker",kid:"synthetic-control-key",jti:randomUUID(),dispatchId:grant.dispatchId,runId,revisionId,userId,projectId,approvedContentDigest:grant.approvedContentDigest,issuedAt:now,notBefore:now,expiresAt:now+60000};
 const ticket=signExecutionTicket(ticketPayload,priv);return {runId,userId,projectId,revisionId,principalId,deploymentId,nodeLease,bearer,grant,holder,requestDigest,ticket,ticketPayload,billId,jobId,specId:plan.id,epochId};
}
type Fixture=Awaited<ReturnType<typeof seed>>;
function request(f:Fixture,operation:"closing-seal"|"model-register"|"model-bootstrap"|"claim"|"renew"|"status"|"bootstrap"|"effect-admit"|"fence-report",changes:Record<string,unknown>={},headers:Record<string,string>={}){
 return new Request(`http://localhost/api/internal/a1/grants/${f.grant.dispatchId}/${operation}`,{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${f.bearer}`,...headers},body:JSON.stringify({...f.holder,requestDigest:f.requestDigest,...((operation==="claim"||operation==="bootstrap")?{ticket:f.ticket}:{}),...changes})});
}
const context=(f:Fixture)=>({params:Promise.resolve({dispatchId:f.grant.dispatchId})});
async function state(f:Fixture){return (await prisma.$queryRawUnsafe<Array<{state:string;leaseUntil:bigint|null}>>("SELECT state,leaseUntil FROM AgentExecutionGrant WHERE runId=?",f.runId))[0];}

test("real route + Prisma + frozen resolver + P256: concurrent claim starts once and replays reconcile",async()=>{
 const f=await seed();const results=await Promise.all([claim(request(f,"claim"),context(f)),claim(request(f,"claim"),context(f))]);
 assert.deepEqual(results.map(r=>r.status),[200,200]);const bodies=await Promise.all(results.map(r=>r.json()));assert.deepEqual(bodies.map(b=>b.action).sort(),["reconcile","start"]);
 assert.equal((await state(f)).state,"claimed");assert.equal((await (await renew(request(f,"renew"),context(f))).json()).action,"continue");
 const result=await (await status(request(f,"status"),context(f))).json();assert.equal(result.authority,true);
 assert.equal(JSON.stringify(bodies).includes(f.nodeLease),false);assert.equal(JSON.stringify(bodies).includes(f.bearer),false);
});

test("strict body, URL, bearer and ambiguous Authorization rejection do not claim",async()=>{
 const f=await seed();for(const extra of [{userId:f.userId},{projectId:f.projectId},{leaseMs:999999},{unknown:true},{epoch:1.5}])assert.equal((await claim(request(f,"claim",extra),context(f))).status,400);
 for(const auth of [`Bearer ${f.bearer}, Bearer ${f.bearer}`,`Bearer ${f.bearer} extra`,`Basic ${f.bearer}`,"Bearer bad"]){const r=await claim(request(f,"claim",{},{authorization:auth}),context(f));assert.equal(r.status,401);assert.equal((await r.text()).includes(f.bearer),false);}
 const headers=new Headers({"content-type":"application/json"});headers.append("authorization",`Bearer ${f.bearer}`);headers.append("authorization",`Bearer ${f.bearer}`);
 assert.equal((await claim(new Request("http://localhost/claim",{method:"POST",headers,body:JSON.stringify({...f.holder,requestDigest:f.requestDigest,ticket:f.ticket})}),context(f))).status,401);
 assert.equal((await claim(request(f,"claim"),{params:Promise.resolve({dispatchId:"not-a-64hex-dispatch"})})).status,400);
 assert.equal((await claim(request(f,"claim",{},{"content-type":"text/plain"}),context(f))).status,400);
 assert.equal((await claim(new Request("http://localhost/claim",{method:"POST",headers:{authorization:`Bearer ${f.bearer}`,"content-type":"application/json"},body:"x".repeat(13000)}),context(f))).status,400);
 assert.equal((await state(f)).state,"issued");
});

test("wrong principal instance, holder, request digest and ticket authority fail closed",async()=>{
 const f=await seed(),other=await seed();
 for(const changes of [{instance:"different"},{executionId:randomUUID()},{startNonce:randomUUID()},{epoch:2},{requestDigest:"f".repeat(64)}])assert.equal((await claim(request(f,"claim",changes),context(f))).status,409);
 assert.equal((await claim(request(f,"claim",{},{authorization:`Bearer ${other.bearer}`}),context(f))).status,409);
 for(const changes of [{action:"stage" as const},{issuer:"other-issuer"},{audience:"other-audience"},{userId:other.userId},{dispatchId:"f".repeat(64)}])assert.equal((await claim(request(f,"claim",{ticket:signExecutionTicket({...f.ticketPayload,...changes},priv)}),context(f))).status,409);
 assert.equal((await state(f)).state,"issued");
});

test("long tasks renew with current principal after initial claim ticket expires",async t=>{
 const base=Date.now();t.mock.timers.enable({apis:["Date"],now:base});
 const f=await seed();assert.equal((await claim(request(f,"claim"),context(f))).status,200);
 for(const advance of [20000,20000,21000]){t.mock.timers.tick(advance);const r=await renew(request(f,"renew"),context(f));assert.equal(r.status,200);assert.equal((await r.json()).action,"continue");}
 assert.equal((await claim(request(f,"claim"),context(f))).status,409,"expired initial ticket cannot claim");
 assert.equal((await (await status(request(f,"status"),context(f))).json()).authority,true);
});

test("principal revocation serializes before claim and renew in the same SQLite writer transaction",async()=>{
 for(const operation of ["claim","renew"] as const){
 const f=await seed();if(operation==="renew")assert.equal((await claim(request(f,"claim"),context(f))).status,200);
 let locked!:()=>void,release!:()=>void;const gotLock=new Promise<void>(r=>{locked=r;}),released=new Promise<void>(r=>{release=r;});
 const revocation=prisma.$transaction(async tx=>{await tx.$executeRawUnsafe("UPDATE AgentRun SET id=id WHERE id=?",f.runId);await tx.$executeRawUnsafe("UPDATE A1RuntimePrincipal SET status='revoked' WHERE id=?",f.principalId);locked();await released;});
 await gotLock;const handler=operation==="claim"?claim:renew;let finished=false;const response=handler(request(f,operation),context(f)).then(r=>{finished=true;return r;});
 await new Promise(r=>setTimeout(r,15));assert.equal(finished,false,"route cannot read stale active principal while revocation holds writer lock");release();await revocation;assert.equal((await response).status,401);
 assert.equal((await state(f)).state,operation==="claim"?"issued":"claimed");
 }
});

test("cancellation and approval drift prevent first claim; unknown and expired holders never renew",async()=>{
 const cancelled=await seed();await prisma.agentRun.update({where:{id:cancelled.runId},data:{cancelRequestedAt:new Date()}});assert.equal((await claim(request(cancelled,"claim"),context(cancelled))).status,409);
 const drift=await seed();{const prior=await prisma.agentPlanRevision.findUniqueOrThrow({where:{id:drift.revisionId}});await prisma.agentPlanRevision.update({where:{id:drift.revisionId},data:{planJson:JSON.stringify({...JSON.parse(prior.planJson),memMb:512})}});}assert.equal((await claim(request(drift,"claim"),context(drift))).status,409);
 for(const change of ["unknown","expired","cancel"]){const f=await seed();assert.equal((await claim(request(f,"claim"),context(f))).status,200);
 if(change==="unknown")await prisma.$executeRawUnsafe("UPDATE AgentExecutionGrant SET state='unknown' WHERE runId=?",f.runId);
 if(change==="expired")await prisma.$executeRawUnsafe("UPDATE AgentExecutionGrant SET leaseUntil=? WHERE runId=?",Date.now()-1,f.runId);
 if(change==="cancel")await prisma.agentRun.update({where:{id:f.runId},data:{cancelRequestedAt:new Date()}});
 const r=await renew(request(f,"renew"),context(f));assert.equal(r.status,200);assert.equal((await r.json()).action,"stop_required");assert.equal((await state(f)).state,"unknown");}
});

test("close fence, changed Node lease, missing binding and revoked control key refuse claim",async()=>{
 const close=await seed();await prisma.$executeRawUnsafe("INSERT INTO RuntimeBillingCloseIntent VALUES(?,?,?,'local','','settle',0,'synthetic-fence',?,?,'prepared')",close.runId,close.jobId,close.billId,"a".repeat(64),"b".repeat(64));assert.equal((await claim(request(close,"claim"),context(close))).status,409);
 const settled=await seed();await prisma.taskBill.update({where:{id:settled.billId},data:{status:"settled"}});assert.equal((await claim(request(settled,"claim"),context(settled))).status,409);
 const lease=await seed();await prisma.agentRun.update({where:{id:lease.runId},data:{workerLeaseToken:"changed-node-lease"}});assert.equal((await claim(request(lease,"claim"),context(lease))).status,409);
 const missing=await seed();await prisma.$executeRawUnsafe("UPDATE AgentExecutionGrant SET dispatchId=? WHERE runId=?","f".repeat(64),missing.runId);assert.equal((await claim(request(missing,"claim"),context(missing))).status,409);
 const revoked=await seed();await prisma.$executeRawUnsafe("UPDATE A1ExecutionTicketKey SET status='revoked'");try{assert.equal((await claim(request(revoked,"claim"),context(revoked))).status,409);}finally{await prisma.$executeRawUnsafe("UPDATE A1ExecutionTicketKey SET status='active'");}
});

test("funding epoch quarantine serializes before claim, renew and status and never extends execution",async()=>{
 for(const operation of ["claim","renew","status"] as const){
 const f=await seed();if(operation!=="claim")assert.equal((await claim(request(f,"claim"),context(f))).status,200);
 const before=await state(f);
 let locked!:()=>void,release!:()=>void;const gotLock=new Promise<void>(r=>{locked=r;}),released=new Promise<void>(r=>{release=r;});
 const quarantine=prisma.$transaction(async tx=>{await tx.$executeRawUnsafe("UPDATE AgentRun SET id=id WHERE id=?",f.runId);await tx.$executeRawUnsafe("UPDATE RuntimeFundingEpoch SET state='quarantined' WHERE epochId=?",f.epochId);locked();await released;});
 await gotLock;const handler=operation==="claim"?claim:operation==="renew"?renew:status;let finished=false;
 const response=handler(request(f,operation),context(f)).then(r=>{finished=true;return r;});
 await new Promise(r=>setTimeout(r,15));assert.equal(finished,false);release();await quarantine;
 assert.equal((await response).status,409);assert.deepEqual(await state(f),before,"quarantined funding cannot claim or renew");
 await assert.rejects(authority.withPrismaGrantAuthority(async(tx)=>{await tx.execute("UPDATE AgentRun SET id=id WHERE id=?",f.runId);await authority.assertRuntimeGrantFunded(tx,f.runId);}),/funding_epoch_invalid/);
 }
});

test("bill.running alone is not funding authority and production mode never borrows the test verifier",async()=>{
 const invalidLedger=await seed();await prisma.walletLedger.updateMany({where:{billId:invalidLedger.billId,kind:"freeze"},data:{amountFen:99}});
 assert.equal((await claim(request(invalidLedger,"claim"),context(invalidLedger))).status,409);assert.equal((await state(invalidLedger)).state,"issued");
 const noProductionAuthority=await seed();const previous=process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE;delete process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE;
 try{assert.equal((await claim(request(noProductionAuthority,"claim"),context(noProductionAuthority))).status,409);}finally{process.env.BIOAGENT_TEST_FUNDING_EPOCH_FIXTURE=previous;}
 assert.equal((await state(noProductionAuthority)).state,"issued");
});


const generation=()=>({guardianGeneration:randomBytes(32).toString("hex"),storageGeneration:randomBytes(32).toString("hex")});
test("bootstrap atomically claims and registers generation; only one concurrent caller receives projection",async()=>{
 const f=await seed(),g=generation();
 const replies=await Promise.all([bootstrap(request(f,"bootstrap",g),context(f)),bootstrap(request(f,"bootstrap",g),context(f))]);
 assert.deepEqual(replies.map(r=>r.status),[200,200]);const bodies=await Promise.all(replies.map(r=>r.json()));
 assert.deepEqual(bodies.map(b=>b.action).sort(),["reconcile","start"]);
 const projection=bodies.find(b=>b.action==="start").projection;
 assert.equal(projection.runId,f.runId);assert.equal(projection.revisionId,f.revisionId);assert.equal(projection.revision,1);
 assert.equal(projection.guardianGeneration,g.guardianGeneration);assert.equal(projection.storageGeneration,g.storageGeneration);
 assert.equal(projection.requestDigest,f.requestDigest);assert.equal(JSON.parse(projection.approvedPlanJson).params.execution,"a1");
 assert.equal(projection.executionCaps.image,dockerConfig.image);
 assert.equal(JSON.stringify(projection).includes(f.bearer),false);assert.equal(JSON.stringify(projection).includes(f.nodeLease),false);
 assert.equal(bodies.find(b=>b.action==="reconcile").projection,undefined);
 assert.equal((await bootstrap(request(f,"bootstrap",generation()),context(f))).status,409);
 const rows=await prisma.$queryRawUnsafe<Array<{guardianGeneration:string}>>("SELECT guardianGeneration FROM A1GuardianBootstrap WHERE dispatchId=?",f.grant.dispatchId);
 assert.equal(rows.length,1);assert.equal(rows[0].guardianGeneration,g.guardianGeneration);
});
test("already claimed grant cannot bootstrap from a new or empty guardian database",async()=>{
 const f=await seed();assert.equal((await claim(request(f,"claim"),context(f))).status,200);
 assert.equal((await bootstrap(request(f,"bootstrap",generation()),context(f))).status,409);
 const rows=await prisma.$queryRawUnsafe<Array<{dispatchId:string}>>("SELECT dispatchId FROM A1GuardianBootstrap WHERE dispatchId=?",f.grant.dispatchId);assert.equal(rows.length,0);
});
test("invalid or reused storage generation never leaves a partially claimed second grant",async()=>{
 const f=await seed(),g=generation();
 assert.equal((await bootstrap(request(f,"bootstrap",{...g,guardianGeneration:"not-a-generation"}),context(f))).status,400);
 assert.equal((await state(f)).state,"issued");
 assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);
 const second=await seed();assert.equal((await bootstrap(request(second,"bootstrap",{...generation(),storageGeneration:g.storageGeneration}),context(second))).status,409);
 assert.equal((await state(second)).state,"issued");
});


test("bootstrap rejects duplicate and escaped-alias keys without changing authority",async()=>{
 const f=await seed(),g=generation();const raw=JSON.stringify({...f.holder,requestDigest:f.requestDigest,ticket:f.ticket,...g});
 const additions=['"epoch":1','"epoch":2','"\\u0065poch":1'.replace('\\\\','\\'),`"guardianGeneration":"${g.guardianGeneration}"`,`"storageGeneration":"${g.storageGeneration}"`];
 // Explicit JSON source escape, not a decoded JavaScript property alias.
 additions[2]='"'+String.fromCharCode(92)+'u0065poch":1';
 for(const addition of additions){
  const r=await bootstrap(new Request("http://localhost/bootstrap",{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${f.bearer}`},body:raw.slice(0,-1)+','+addition+'}'}),context(f));
  assert.equal(r.status,400);assert.equal((await state(f)).state,"issued");
 }
 const bound=await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1GuardianBootstrap WHERE dispatchId=?",f.grant.dispatchId);assert.equal(bound.length,0);
});
test("Docker semantic slots prevent new-operation replay and enforce observed exact-container DAG",async()=>{
 const f=await seed(),g=generation();assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);
 const create={...g,operationId:sha("create"+f.runId),phase:"docker_create",payloadDigest:sha("create-payload"),containerId:null,daemonId:"daemon-test"};
 const premature={...create,operationId:sha("start"+f.runId),phase:"docker_start",containerId:"a".repeat(64)};
 assert.equal((await admit(request(f,"effect-admit",premature),context(f))).status,409);
 assert.equal((await report(request(f,"fence-report",{...premature,observation:"started"}),context(f))).status,409);
 const first=await (await admit(request(f,"effect-admit",create),context(f))).json();assert.equal(first.action,"admit");assert.ok(first.deadlineMs-first.serverNowMs<=2000);
 assert.equal((await (await admit(request(f,"effect-admit",create),context(f))).json()).action,"reconcile");
 assert.equal((await admit(request(f,"effect-admit",{...create,operationId:sha("new-id")}),context(f))).status,409);
 assert.equal((await admit(request(f,"effect-admit",{...create,guardianGeneration:sha("old-guardian")}),context(f))).status,409);
 const observed={...create,containerId:"a".repeat(64),observation:"created"};assert.equal((await report(request(f,"fence-report",observed),context(f))).status,200);
 assert.equal((await report(request(f,"fence-report",{...observed,containerId:"b".repeat(64)}),context(f))).status,409);
 assert.equal((await (await admit(request(f,"effect-admit",premature),context(f))).json()).action,"admit");
 assert.equal((await (await admit(request(f,"effect-admit",premature),context(f))).json()).action,"reconcile");
 assert.equal((await admit(request(f,"effect-admit",{...premature,operationId:sha("start2")}),context(f))).status,409);
 const started={...premature,observation:"started"};
 assert.equal((await report(request(f,"fence-report",started),context(f))).status,200);
 assert.equal((await report(request(f,"fence-report",started),context(f))).status,200);
 for(const changed of [{containerId:"b".repeat(64)},{daemonId:"other-daemon"},{operationId:sha("different-start")},{guardianGeneration:sha("different-guardian")}]){
  assert.equal((await report(request(f,"fence-report",{...started,...changed}),context(f))).status,409);
 }
 const receipt=await prisma.$queryRawUnsafe<Array<{containerId:string}>>("SELECT containerId FROM A1StartedEffect WHERE dispatchId=?",f.grant.dispatchId);
 assert.equal(receipt.length,1);assert.equal(receipt[0].containerId,premature.containerId);
 await assert.rejects(prisma.$executeRawUnsafe("DELETE FROM A1StartedEffect WHERE dispatchId=?",f.grant.dispatchId));

});
test("a legacy claim without durable guardian bootstrap cannot admit effects",async()=>{
 const f=await seed();await claim(request(f,"claim"),context(f));
 assert.equal((await admit(request(f,"effect-admit",{...generation(),operationId:sha("unbound"),phase:"docker_create",payloadDigest:sha("payload"),containerId:null,daemonId:"daemon-test"}),context(f))).status,409);
});

test("effect denial commits sticky unknown; same-token heartbeat cannot revive the holder",async()=>{
 const f=await seed(),g=generation();assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);
 const command={...g,operationId:sha("expired"+f.runId),phase:"docker_create",payloadDigest:sha("body"),containerId:null,daemonId:"daemon-test"};
 await prisma.agentRun.update({where:{id:f.runId},data:{workerLeaseUntil:new Date(Date.now()-1000)}});
 assert.equal((await admit(request(f,"effect-admit",command),context(f))).status,409);
 assert.equal((await state(f)).state,"unknown");
 await prisma.agentRun.update({where:{id:f.runId},data:{workerLeaseUntil:new Date(Date.now()+180000)}});
 assert.equal((await admit(request(f,"effect-admit",command),context(f))).status,409);
 assert.equal((await state(f)).state,"unknown");
 const admissions=await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1EffectAdmission WHERE dispatchId=?",f.grant.dispatchId);assert.equal(admissions.length,0);
});

test("late A1 heartbeat never resurrects an expired Node lease or claimed execution",async()=>{
 const f=await seed(),g=generation();await bootstrap(request(f,"bootstrap",g),context(f));
 const {renewA1WorkerLease}=await import("../src/lib/agent/runtime/a1-worker-heartbeat");
 assert.equal(await renewA1WorkerLease(f.runId,f.nodeLease),true);
 const expired=new Date(Date.now()-1000);await prisma.agentRun.update({where:{id:f.runId},data:{workerLeaseUntil:expired}});
 assert.equal(await renewA1WorkerLease(f.runId,f.nodeLease),false);assert.equal((await state(f)).state,"unknown");
 const run=await prisma.agentRun.findUniqueOrThrow({where:{id:f.runId}});assert.equal(run.workerLeaseUntil?.getTime(),expired.getTime());
 assert.equal(await renewA1WorkerLease(f.runId,f.nodeLease),false);assert.equal((await state(f)).state,"unknown");
});

test("A1 heartbeat samples time after the writer barrier and never revives an expired lease",async()=>{
 const f=await seed(),g=generation();await bootstrap(request(f,"bootstrap",g),context(f));
 const {renewA1WorkerLease}=await import("../src/lib/agent/runtime/a1-worker-heartbeat");
 const expiry=Date.now()+60_000;let now=expiry-1000,clockReads=0;
 await prisma.agentRun.update({where:{id:f.runId},data:{workerLeaseUntil:new Date(expiry)}});
 let release!:()=>void,locked!:()=>void;
 const barrier=new Promise<void>(r=>{release=r;}),ready=new Promise<void>(r=>{locked=r;});
 const writer=prisma.$transaction(async tx=>{
  await tx.$executeRawUnsafe("UPDATE AgentRun SET id=id WHERE id=?",f.runId);locked();await barrier;
 });
 await ready;
 const heartbeat=renewA1WorkerLease(f.runId,f.nodeLease,()=>{clockReads++;return now;});
 try {await new Promise(r=>setTimeout(r,50));assert.equal(clockReads,0);now=expiry+1;}finally{release();}
 await writer;assert.equal(await heartbeat,false);assert.equal((await state(f)).state,"unknown");
 assert.equal((await prisma.agentRun.findUniqueOrThrow({where:{id:f.runId}})).workerLeaseUntil?.getTime(),expiry);
});
test("A1 heartbeat rechecks expiry after funding validation",async()=>{
 const f=await seed(),g=generation();await bootstrap(request(f,"bootstrap",g),context(f));
 const {renewA1WorkerLease}=await import("../src/lib/agent/runtime/a1-worker-heartbeat");
 const expiry=Date.now()+60_000;let reads=0;
 await prisma.agentRun.update({where:{id:f.runId},data:{workerLeaseUntil:new Date(expiry)}});
 assert.equal(await renewA1WorkerLease(f.runId,f.nodeLease,()=>++reads===1?expiry-1:expiry),false);
 assert.equal(reads,2);assert.equal((await state(f)).state,"unknown");
 assert.equal((await prisma.agentRun.findUniqueOrThrow({where:{id:f.runId}})).workerLeaseUntil?.getTime(),expiry);
});
test("production monitor observes real claimed grant then commits cancellation quarantine",async()=>{
 const f=await seed(),g=generation();await bootstrap(request(f,"bootstrap",g),context(f));
 await prisma.agentRun.update({where:{id:f.runId},data:{startedAt:new Date()}});
 const {waitForA1Execution}=await import("../src/lib/agent/runtime/a1-execution-monitor");
 const abort=new AbortController();const timer=setTimeout(()=>abort.abort(),100);
 try{
  await assert.rejects(waitForA1Execution({binding:{runId:f.runId,revisionId:f.revisionId,userId:f.userId,projectId:f.projectId},revision:1,nodeLeaseToken:f.nodeLease,
   envelope:{dispatchId:f.grant.dispatchId,holder:f.holder,requestDigest:f.requestDigest,approvedContentDigest:f.grant.approvedContentDigest,ticket:f.ticket,expiresAt:Date.now()+30000},signal:abort.signal}),
   (error:unknown)=>error instanceof Error&&error.message==="a1_execution_outcome_unknown"&&"reason" in error&&error.reason==="cancel_pending");
 }finally{clearTimeout(timer);}
 assert.equal((await state(f)).state,"unknown");
 assert.equal((await prisma.agentRun.findUniqueOrThrow({where:{id:f.runId}})).status,"execution_unknown");
});

async function executingFixture(){
 const f=await seed(),g=generation();await prisma.agentRun.update({where:{id:f.runId},data:{startedAt:new Date()}});
 assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);
 const create={...g,operationId:sha("exec-create"+f.runId),phase:"docker_create",payloadDigest:sha("create"),containerId:null,daemonId:"4ae420d9-e221-42a2-bb27-d55795e61444"};
 assert.equal((await admit(request(f,"effect-admit",create),context(f))).status,200);
 assert.equal((await report(request(f,"fence-report",{...create,containerId:"a".repeat(64),observation:"created"}),context(f))).status,200);
 const start={...create,phase:"docker_start",operationId:sha("exec-start"+f.runId),containerId:"a".repeat(64)};
 assert.equal((await admit(request(f,"effect-admit",start),context(f))).status,200);
 assert.equal((await report(request(f,"fence-report",{...start,observation:"started"}),context(f))).status,200);
 const payload={language:"python",maxRuntimeMs:100,sourceSha256:sha("print(1)\n")};
 const cmd={...g,...payload,phase:"docker_exec",slot:"tool:1",sequence:1,operationId:sha("exec1"+f.runId),payloadDigest:sha(JSON.stringify(payload)),containerId:start.containerId,daemonId:start.daemonId};
 return {f,cmd};
}
test("exec admission enforces single send, ordered completion and frozen tool budget",async()=>{
 const {f,cmd}=await executingFixture();
 assert.equal((await (await execAdmit(request(f,"exec-admit",cmd),context(f))).json()).action,"admit");
 assert.equal((await (await execAdmit(request(f,"exec-admit",cmd),context(f))).json()).action,"reconcile");
 assert.equal((await execAdmit(request(f,"exec-admit",{...cmd,operationId:sha("alternate")}),context(f))).status,409);
 const second={...cmd,slot:"tool:2",sequence:2,operationId:sha("exec2"+f.runId)};
 assert.equal((await execAdmit(request(f,"exec-admit",second),context(f))).status,409);
 assert.equal((await execReport(request(f,"exec-report",{...cmd,observation:"finished",responseDigest:sha("frame-response")}),context(f))).status,200);
 assert.equal((await execReport(request(f,"exec-report",{...cmd,observation:"finished",responseDigest:sha("frame-response")}),context(f))).status,200);
 assert.equal((await execReport(request(f,"exec-report",{...cmd,observation:"finished",responseDigest:sha("changed-response")}),context(f))).status,409);
 assert.equal((await (await execAdmit(request(f,"exec-admit",second),context(f))).json()).action,"admit");
 assert.equal((await execReport(request(f,"exec-report",{...second,observation:"finished",responseDigest:sha("frame-response2")}),context(f))).status,200);
 assert.equal((await execAdmit(request(f,"exec-admit",{...cmd,slot:"tool:3",sequence:3,operationId:sha("exec3")}),context(f))).status,409);
 assert.equal((await state(f)).state,"claimed");
});
test("unknown exec response commits session quarantine and cannot mint another slot",async()=>{
 const {f,cmd}=await executingFixture();assert.equal((await execAdmit(request(f,"exec-admit",cmd),context(f))).status,200);
 assert.equal((await execReport(request(f,"exec-report",{...cmd,observation:"unknown",responseDigest:null}),context(f))).status,200);
 assert.equal((await state(f)).state,"unknown");
 assert.equal((await execReport(request(f,"exec-report",{...cmd,observation:"finished",responseDigest:sha("cannot-reverse-unknown")}),context(f))).status,409);
 assert.equal((await execAdmit(request(f,"exec-admit",{...cmd,slot:"tool:2",sequence:2,operationId:sha("other")}),context(f))).status,409);
 await assert.rejects(prisma.$executeRawUnsafe("DELETE FROM A1ExecAdmission WHERE dispatchId=?",f.grant.dispatchId));
});
test("exec source digest and remaining wall budget cannot be replaced by caller claims",async()=>{
 const {f,cmd}=await executingFixture();
 assert.equal((await execAdmit(request(f,"exec-admit",{...cmd,sourceSha256:sha("different-source")}),context(f))).status,409);
 const excessive={language:cmd.language,maxRuntimeMs:20000,sourceSha256:cmd.sourceSha256};
 assert.equal((await execAdmit(request(f,"exec-admit",{...cmd,...excessive,payloadDigest:sha(JSON.stringify(excessive))}),context(f))).status,409);
 assert.equal((await execAdmit(request(f,"exec-admit",{...cmd,sequence:true}),context(f))).status,400);
 assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1ExecAdmission WHERE dispatchId=?",f.grant.dispatchId)).length,0);
});

test("slow frozen-policy reads cannot renew or preserve an expired holder",async()=>{
 for(const operation of ["renew","holderStatus"] as const){
  const f=await seed(),g=generation();await bootstrap(request(f,"bootstrap",g),context(f));
  const expiry=Date.now()+1000;let clock=expiry-1,policyReads=0;
  await prisma.$executeRawUnsafe("UPDATE AgentExecutionGrant SET leaseUntil=? WHERE dispatchId=?",expiry,f.grant.dispatchId);
  const result=await prisma.$transaction(async client=>{
   const tx=closeGrantSql(client);await authority.assertRuntimeGrantFunded(tx,f.runId);
   const wrapped={execute:tx.execute,query:async<T>(sql:string,...args:(string|number|null)[]):Promise<T[]>=>{
    const rows=await tx.query<T>(sql,...args);
    if(sql.includes("AgentRunEvent")&&sql.includes("approval_evidence")){policyReads++;await new Promise(r=>setTimeout(r,10));clock=expiry;}
    return rows;
   }};
   const store=authority.createRuntimeGrantStore({transaction:fn=>fn(wrapped)},()=>clock);
   const binding={runId:f.runId,revisionId:f.revisionId,userId:f.userId,projectId:f.projectId};
   return operation==="renew"?store.renew(binding,f.holder,f.grant.dispatchId,30000):store.holderStatus(binding,f.holder,f.grant.dispatchId);
  });
  assert.ok(policyReads>0);assert.equal((await state(f)).state,"unknown");
  if("action" in result)assert.equal(result.action,"stop_required");else assert.equal(result.authority,false);
  assert.equal((await state(f)).leaseUntil,BigInt(expiry));
 }
});
test("exec persisted ledger rejects NULL finished evidence and invalid numeric types",async()=>{
 const {f,cmd}=await executingFixture();await execAdmit(request(f,"exec-admit",cmd),context(f));
 await assert.rejects(prisma.$executeRawUnsafe("UPDATE A1ExecAdmission SET state='finished',responseDigest=NULL WHERE dispatchId=?",f.grant.dispatchId));
 await assert.rejects(prisma.$executeRawUnsafe("UPDATE A1ExecAdmission SET state='finished',responseDigest=? WHERE dispatchId=?","X".repeat(64),f.grant.dispatchId));
 const rows=await prisma.$queryRawUnsafe<Array<{state:string}>>("SELECT state FROM A1ExecAdmission WHERE dispatchId=?",f.grant.dispatchId);assert.equal(rows[0].state,"admitted");
 for(const sequence of [1.5,0,101])await assert.rejects(prisma.$executeRawUnsafe("INSERT INTO A1ExecAdmission VALUES(?,?,?,?,?,?,?,?,?,?,?,?, 'admitted',NULL)",sha(String(sequence)),sequence,sha("op"+sequence),`tool:${sequence}`,cmd.payloadDigest,cmd.containerId,cmd.daemonId,cmd.language,cmd.sourceSha256,100,1000,1100));
});

test("concurrent same-slot exec requests commit exactly one operation",async()=>{
 const {f,cmd}=await executingFixture();
 const statuses=await Promise.all([cmd,{...cmd,operationId:sha("competitor"+f.runId)}].map(async body=>(await execAdmit(request(f,"exec-admit",body),context(f))).status));
 assert.deepEqual(statuses.sort(),[200,409]);
 assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1ExecAdmission WHERE dispatchId=?",f.grant.dispatchId)).length,1);
});

test("model-bootstrap delivers only exact server-frozen policy after authenticated guardian binding", async()=>{
 const f=await seed(),g=generation();
 assert.equal((await modelBootstrap(request(f,"model-bootstrap",g),context(f))).status,409);
 assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);
 const response=await modelBootstrap(request(f,"model-bootstrap",g),context(f));assert.equal(response.status,200);
 const body=await response.json();
 const frozen=await prisma.agentModelApproval.findUniqueOrThrow({where:{runId:f.runId}});
 assert.equal(body.action,"model_policy");assert.equal(body.policyJson,frozen.policyJson);assert.equal(body.policyHash,frozen.policyHash);
 const {guardianModelBindingDigest}=await import("../src/lib/agent/runtime/a1-guardian-model-registration");
 assert.equal(body.bindingDigest,guardianModelBindingDigest(body.binding));assert.equal(body.binding.runId,f.runId);
 assert.equal(body.deploymentPin.deploymentId,f.deploymentId);assert.equal(body.deploymentPin.ledgerInstanceId,sha("ledger"+f.deploymentId));assert.equal(body.deploymentPin.configVersion,1);
 assert.equal(body.binding.revisionId,f.revisionId);assert.equal(body.binding.modelPolicyHash,frozen.policyHash);
 assert.equal(body.binding.guardianGeneration,g.guardianGeneration);assert.ok(body.leaseDurationMs>0&&body.leaseDurationMs<=30000);
 assert.equal(JSON.stringify(body).includes(f.bearer),false);assert.equal(JSON.stringify(body).includes(f.nodeLease),false);
 assert.equal("permit" in body,false);assert.equal("modelCapability" in body,false);
 for(const extra of [{policyJson:frozen.policyJson},{guardianGeneration:sha("wrong-generation")},{storageGeneration:sha("wrong-storage")}]){
  assert.equal((await modelBootstrap(request(f,"model-bootstrap",{...g,...extra}),context(f))).status,"policyJson" in extra?400:409);
 }
 assert.equal((await modelBootstrap(request(f,"model-bootstrap",g,{authorization:"Bearer wrong"}),context(f))).status,401);
});

test("model-bootstrap refuses changed frozen approval and expired worker lease",async()=>{
 const f=await seed(),g=generation();assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);
 await prisma.agentModelApproval.update({where:{runId:f.runId},data:{policyJson:"{}"}});
 assert.equal((await modelBootstrap(request(f,"model-bootstrap",g),context(f))).status,409);
 const other=await seed(),gen=generation();assert.equal((await bootstrap(request(other,"bootstrap",gen),context(other))).status,200);
 await prisma.agentRun.update({where:{id:other.runId},data:{workerLeaseUntil:new Date(Date.now()-1000)}});
 assert.equal((await modelBootstrap(request(other,"model-bootstrap",gen),context(other))).status,409);
});

test("model-bootstrap requires an exact active operator pin, never caller-chosen ledger identity",async()=>{
 const f=await seed(),g=generation();assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);
 const where={namespace_key:{namespace:"a1-guardian-model",key:f.deploymentId}};
 const original=await prisma.platformConfig.findUniqueOrThrow({where});
 const pin=JSON.parse(original.valueJson);
 for(const raw of [JSON.stringify({...pin,status:"revoked"}),JSON.stringify({...pin,ledgerInstanceId:"A".repeat(64)}),JSON.stringify({...pin,extra:1}),original.valueJson.slice(0,-1)+',"status":"active"}']){
  await prisma.platformConfig.update({where,data:{valueJson:raw}});
  assert.equal((await modelBootstrap(request(f,"model-bootstrap",g),context(f))).status,409);
 }
 await prisma.platformConfig.update({where,data:{valueJson:original.valueJson}});
 assert.equal((await modelBootstrap(request(f,"model-bootstrap",{...g,ledgerInstanceId:pin.ledgerInstanceId}),context(f))).status,400);
 assert.equal((await modelBootstrap(request(f,"model-bootstrap",{...g,deploymentId:f.deploymentId}),context(f))).status,400);
 await prisma.platformConfig.delete({where});
 assert.equal((await modelBootstrap(request(f,"model-bootstrap",g),context(f))).status,409);
});

async function registrationFixture(){
 const f=await seed(),g=generation();assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);
 const r=await modelBootstrap(request(f,"model-bootstrap",g),context(f));assert.equal(r.status,200);const projection=await r.json();
 const {expectedModelRegistration}=await import("../src/lib/agent/runtime/a1-model-registration-store");
 const {MODEL_REGISTER_FIELDS}=await import("../src/lib/agent/runtime/a1-model-register");
 const expected=expectedModelRegistration(projection);const command=Object.fromEntries(MODEL_REGISTER_FIELDS.map(k=>[k,expected[k]]));
 return {f,g,command};
}
test("model-register persists exact immutable metadata once and concurrent exact replay reconciles",async()=>{
 const {f,g,command}=await registrationFixture();
 const results=await Promise.all([modelRegister(request(f,"model-register",{...g,...command}),context(f)),modelRegister(request(f,"model-register",{...g,...command}),context(f))]);
 assert.deepEqual(results.map(r=>r.status),[200,200]);const bodies=await Promise.all(results.map(r=>r.json()));assert.deepEqual(bodies.map(b=>b.action).sort(),["reconcile","registered"]);
 const rows=await prisma.$queryRawUnsafe<Array<{bindingJson:string;registrationDigest:string}>>("SELECT * FROM A1ModelRegistration WHERE dispatchId=?",f.grant.dispatchId);
 assert.equal(rows.length,1);assert.equal(rows[0].registrationDigest,command.registrationDigest);assert.equal(JSON.parse(rows[0].bindingJson).runId,f.runId);
 await assert.rejects(prisma.$executeRawUnsafe("UPDATE A1ModelRegistration SET ledgerInstanceId=? WHERE dispatchId=?",sha("replacement"),f.grant.dispatchId));
 await assert.rejects(prisma.$executeRawUnsafe("DELETE FROM A1ModelRegistration WHERE dispatchId=?",f.grant.dispatchId));
 assert.equal((await modelRegister(request(f,"model-register",{...g,...command,registrationDigest:sha("forged")}),context(f))).status,409);
});
test("model-register rejects alternate ledger, client authority and cross-generation report",async()=>{
 const {f,g,command}=await registrationFixture();
 for(const extra of [{ledgerInstanceId:sha("different")},{contextRegistryDigest:sha("different")},{providerProfileDigest:sha("different")},{modelPolicyHash:sha("different")},{approvedContentDigest:sha("different")},{guardianGeneration:sha("different")}]){
  assert.equal((await modelRegister(request(f,"model-register",{...g,...command,...extra}),context(f))).status,409);
 }
 assert.equal((await modelRegister(request(f,"model-register",{...g,...command,userId:f.userId}),context(f))).status,400);
 assert.equal((await modelRegister(request(f,"model-register",{...g,...command,amount:0}),context(f))).status,400);
 assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1ModelRegistration WHERE dispatchId=?",f.grant.dispatchId)).length,0);
});
test("operator config version change cannot replace or reopen an already registered ledger",async()=>{
 const {f,g,command}=await registrationFixture();assert.equal((await modelRegister(request(f,"model-register",{...g,...command}),context(f))).status,200);
 const where={namespace_key:{namespace:"a1-guardian-model",key:f.deploymentId}};
 await prisma.platformConfig.update({where,data:{version:2}});
 try{
  assert.equal((await modelBootstrap(request(f,"model-bootstrap",g),context(f))).status,409);
  assert.equal((await modelRegister(request(f,"model-register",{...g,...command}),context(f))).status,409);
 }finally{await prisma.platformConfig.update({where,data:{version:1}});}
 assert.equal((await prisma.$queryRawUnsafe<Array<{configVersion:bigint}>>("SELECT configVersion FROM A1ModelRegistration WHERE dispatchId=?",f.grant.dispatchId))[0].configVersion,BigInt(1));
});


async function sealRow(f:Fixture){return (await prisma.$queryRawUnsafe<Array<{sealId:string;inventoryJson:string;inventoryDigest:string;bindingJson:string}>>("SELECT * FROM A1ClosingSeal WHERE runId=?",f.runId))[0];}
test("run-wide seal captures admitted identities, expires safely, and permits only exact late observations",async()=>{
 const {f,cmd}=await executingFixture();assert.equal((await execAdmit(request(f,"exec-admit",cmd),context(f))).status,200);
 // Stop is independent of expired Node/holder lease and quarantined funding.
 await prisma.agentRun.update({where:{id:f.runId},data:{workerLeaseUntil:new Date(0),workerLeaseToken:null}});
 await prisma.$executeRawUnsafe("UPDATE AgentExecutionGrant SET leaseUntil=0 WHERE runId=?",f.runId);
 await prisma.$executeRawUnsafe("UPDATE RuntimeFundingEpoch SET state='quarantined' WHERE epochId=?",f.epochId);
 const response=await closingSeal(request(f,"closing-seal",{reason:"guardian_stop"}),context(f));assert.equal(response.status,200);
 const result=await response.json();assert.equal(result.authority,false);assert.equal(result.previousPermitsRecalled,false);assert.equal(result.cleanupAccepted,false);assert.equal(result.financialAccepted,false);
 const frozen=await sealRow(f),inventory=JSON.parse(frozen.inventoryJson);
 assert.equal(sha(frozen.inventoryJson),frozen.inventoryDigest);assert.equal(inventory.exec.length,1);assert.equal(inventory.exec[0].operationId,cmd.operationId);assert.equal(inventory.exec[0].state,"admitted");assert.equal(inventory.docker.length,2);
 assert.equal(inventory.externalModelHighWater,"unknown");assert.equal(inventory.completeExternalObligations,false);assert.equal(inventory.model[0].state,"unregistered_external_highwater_unknown");
 assert.deepEqual(await (await closingSeal(request(f,"closing-seal",{reason:"guardian_stop"}),context(f))).json(),result);
 assert.equal((await closingSeal(request(f,"closing-seal",{reason:"authority_lost"}),context(f))).status,409);
 assert.equal((await closingSeal(request(f,"closing-seal",{reason:"guardian_stop",startNonce:"foreign"}),context(f))).status,409);
 assert.equal((await (await status(request(f,"status"),context(f))).json()).authority,false);
 assert.equal((await (await renew(request(f,"renew"),context(f))).json()).action,"stop_required");
 assert.equal((await execReport(request(f,"exec-report",{...cmd,observation:"finished",responseDigest:sha("late exact")}),context(f))).status,200);
 assert.equal((await execReport(request(f,"exec-report",{...cmd,operationId:sha("new report"),observation:"finished",responseDigest:sha("late exact")}),context(f))).status,409);
 assert.equal((await execAdmit(request(f,"exec-admit",{...cmd,sequence:2,slot:"tool:2",operationId:sha("new after seal")}),context(f))).status,409);
 assert.equal((await sealRow(f)).inventoryJson,frozen.inventoryJson);
 await assert.rejects(prisma.$executeRawUnsafe("DELETE FROM A1ClosingSeal WHERE runId=?",f.runId));
 await assert.rejects(prisma.$executeRawUnsafe("UPDATE A1ClosingSeal SET reason='authority_lost' WHERE runId=?",f.runId));
});
test("late Docker observation only reconciles its existing admitted ID and cannot open a sealed start",async()=>{
 const f=await seed(),g={guardianGeneration:sha("late-g"+f.runId),storageGeneration:sha("late-s"+f.runId)};
 assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);
 const create={...g,phase:"docker_create",operationId:sha("late-create"+f.runId),payloadDigest:sha("late-payload"),containerId:null,daemonId:"late-daemon"};
 assert.equal((await admit(request(f,"effect-admit",create),context(f))).status,200);
 assert.equal((await closingSeal(request(f,"closing-seal",{reason:"guardian_stop"}),context(f))).status,200);
 const before=await sealRow(f);assert.equal(JSON.parse(before.inventoryJson).docker[0].createdContainerId,null);
 const containerId="b".repeat(64);
 assert.equal((await report(request(f,"fence-report",{...create,containerId,observation:"created"}),context(f))).status,200);
 assert.equal((await report(request(f,"fence-report",{...create,operationId:sha("not admitted"),containerId,observation:"created"}),context(f))).status,409);
 assert.equal((await admit(request(f,"effect-admit",{...create,phase:"docker_start",operationId:sha("late-start"),containerId}),context(f))).status,409);
 assert.equal((await sealRow(f)).inventoryJson,before.inventoryJson);
});
test("run seal fences old revisions and any future dispatch while cancel and monitor remain reachable",async()=>{
 const f=await seed();assert.equal((await claim(request(f,"claim"),context(f))).status,200);
 const oldDispatch=sha("old-dispatch"+f.runId);
 await prisma.$executeRawUnsafe("INSERT INTO RuntimeExecutionOutcomeDispatchBinding SELECT runId,revisionId,?,revision,userId,projectId,approvedContentDigest,requestDigest,deploymentId,signerId,kid,keyFingerprint,executionId,instance,startNonce,epoch FROM RuntimeExecutionOutcomeDispatchBinding WHERE dispatchId=?",oldDispatch,f.grant.dispatchId);
 const revisionId=randomUUID();const prior=await prisma.agentPlanRevision.findUniqueOrThrow({where:{id:f.revisionId}});
 await prisma.agentPlanRevision.create({data:{id:revisionId,runId:f.runId,revision:2,status:"approved",approvedByUserId:f.userId,approvedAt:new Date(),inputHash:prior.inputHash,planJson:prior.planJson,budgetJson:prior.budgetJson}});
 await prisma.agentRun.update({where:{id:f.runId},data:{approvedPlanRevisionId:revisionId}});
 const stopped=await closingSeal(request(f,"closing-seal",{reason:"reconcile_required"}),context(f));assert.equal(stopped.status,200);
 assert.deepEqual(JSON.parse((await sealRow(f)).inventoryJson).dispatches.map((x:{dispatchId:string})=>x.dispatchId).sort(),[oldDispatch,f.grant.dispatchId].sort());
 const holderState=await authority.withPrismaGrantAuthority((tx,store)=>store.holderStatus(f,f.holder,f.grant.dispatchId));assert.equal(holderState.authority,false);
 const {renewA1WorkerLease}=await import("../src/lib/agent/runtime/a1-worker-heartbeat");assert.equal(await renewA1WorkerLease(f.runId,f.nodeLease),false);
 const {waitForA1Execution}=await import("../src/lib/agent/runtime/a1-execution-monitor");
 await assert.rejects(waitForA1Execution({binding:f,revision:1,nodeLeaseToken:f.nodeLease,envelope:{ticket:f.ticket,dispatchId:f.grant.dispatchId,holder:f.holder,requestDigest:f.requestDigest,approvedContentDigest:f.grant.approvedContentDigest,expiresAt:Date.now()+30000}}),/a1_execution_outcome_unknown/);
 const cancelled=await authority.withPrismaGrantAuthority((tx,store)=>store.cancel({...f,revisionId}));assert.equal(cancelled.pendingCleanup,true);
 await assert.rejects(authority.withPrismaGrantAuthority((tx,store)=>store.issueForDispatch({...f,revisionId},f.nodeLease)),/a1_run_closing/);
});
test("seal serializes with claim, Docker, exec and model registration without forgetting issued permits",async()=>{
 for(const kind of ["claim","bootstrap","renew","docker","exec","model"]){
  const setup=kind==="exec"?await executingFixture():kind==="model"?await registrationFixture():{f:await seed()};const f=setup.f;
  let action:()=>Promise<Response>;
  if(kind==="claim")action=()=>claim(request(f,"claim"),context(f));
  else if(kind==="bootstrap"){const g={guardianGeneration:sha("race-g"+f.runId),storageGeneration:sha("race-s"+f.runId)};action=()=>bootstrap(request(f,"bootstrap",g),context(f));}
  else if(kind==="renew"){assert.equal((await claim(request(f,"claim"),context(f))).status,200);action=()=>renew(request(f,"renew"),context(f));}
  else if(kind==="exec")action=()=>execAdmit(request(f,"exec-admit",(setup as Awaited<ReturnType<typeof executingFixture>>).cmd),context(f));
  else if(kind==="model"){const m=setup as Awaited<ReturnType<typeof registrationFixture>>;action=()=>modelRegister(request(f,"model-register",{...m.g,...m.command}),context(f));}
  else {const g={guardianGeneration:sha("seal-g"+f.runId),storageGeneration:sha("seal-s"+f.runId)};assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);action=()=>admit(request(f,"effect-admit",{...g,phase:"docker_create",operationId:sha("seal-create"+f.runId),payloadDigest:sha("create-body"),containerId:null,daemonId:"daemon"}),context(f));}
  const [admission,stop]=await Promise.all([action(),closingSeal(request(f,"closing-seal",{reason:"guardian_stop"}),context(f))]);assert.equal(stop.status,200);assert.ok([200,409].includes(admission.status));
  const snapshot=JSON.parse((await sealRow(f)).inventoryJson);
  if(kind==="docker")assert.equal(snapshot.docker.length,admission.status===200?1:0);
  if(kind==="exec")assert.equal(snapshot.exec.length,admission.status===200?1:0);
  if(kind==="model")assert.equal(snapshot.registrations.length,admission.status===200?1:0);
  assert.equal((await (await status(request(f,"status"),context(f))).json()).authority,false);
  const again=await action();assert.ok(again.status===409 || (await again.json()).action!=="start");
 }
});
test("registered model stop survives operator pin revocation and freezes unknown external high-water",async()=>{
 const {f,g,command}=await registrationFixture();assert.equal((await modelRegister(request(f,"model-register",{...g,...command}),context(f))).status,200);
 const where={namespace_key:{namespace:"a1-guardian-model",key:f.deploymentId}};await prisma.platformConfig.update({where,data:{version:2}});
 try{assert.equal((await closingSeal(request(f,"closing-seal",{reason:"authority_lost"}),context(f))).status,200);
  const inventory=JSON.parse((await sealRow(f)).inventoryJson);assert.equal(inventory.registrations[0].registrationDigest,command.registrationDigest);assert.equal(inventory.model[0].admittedOperationIds,null);assert.equal(inventory.model[0].externalHighWaterComplete,false);
  assert.equal((await modelBootstrap(request(f,"model-bootstrap",g),context(f))).status,409);
 }finally{await prisma.platformConfig.update({where,data:{version:1}});}
});
test("closing inventory schema absence is unavailable, never a zero-operation snapshot",async()=>{
 const f=await seed();const {EXEC_ADMISSION_TRIGGERS}=await import("../src/lib/agent/runtime/a1-exec-admission");
 await prisma.$executeRawUnsafe("DROP TRIGGER A1ExecAdmission_no_delete");
 try{assert.equal((await closingSeal(request(f,"closing-seal",{reason:"guardian_stop"}),context(f))).status,503);assert.equal(await sealRow(f),undefined);}
 finally{await prisma.$executeRawUnsafe(EXEC_ADMISSION_TRIGGERS[1]);}
});

test("raw malformed seal never acknowledges healthy replay or reopens status/admission",async()=>{
 const f=await seed(),g={guardianGeneration:sha("bad-g"+f.runId),storageGeneration:sha("bad-s"+f.runId)};
 assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);
 const {closingCanonical,closingBindingFields}=await import("../src/lib/agent/runtime/a1-closing-seal");
 const rows=await prisma.$queryRawUnsafe<Array<Record<string,unknown>>>("SELECT * FROM RuntimeExecutionOutcomeDispatchBinding WHERE dispatchId=?",f.grant.dispatchId);
 const binding=closingCanonical(Object.fromEntries(closingBindingFields.map(k=>[k,rows[0][k]])));
 await prisma.$executeRawUnsafe("INSERT INTO A1ClosingSeal VALUES(?,?,?,?,?,?,?,'a1-run-closing-seal-v1')",f.runId,sha("bad-seal"),binding,"guardian_stop","{}","a".repeat(64),Date.now());
 assert.equal((await closingSeal(request(f,"closing-seal",{reason:"guardian_stop"}),context(f))).status,409);
 assert.equal((await status(request(f,"status"),context(f))).status,409);
 assert.equal((await admit(request(f,"effect-admit",{...g,phase:"docker_create",operationId:sha("blocked"),payloadDigest:sha("payload"),containerId:null,daemonId:"daemon"}),context(f))).status,409);
 assert.equal((await sealRow(f)).inventoryJson,"{}");
});
// Destructive schema readiness check is last in this isolated database.
test("missing canonical principal schema refuses rather than migrating or falling back",async()=>{
 const f=await seed();await prisma.$executeRawUnsafe("ALTER TABLE A1RuntimePrincipal ADD COLUMN unexpected TEXT");
 assert.equal((await claim(request(f,"claim"),context(f))).status,503);assert.equal((await state(f)).state,"issued");
});



