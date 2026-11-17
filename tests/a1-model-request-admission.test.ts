import { installPrestartFenceFixture } from "./fixtures/prestart-fence-setup";
import { fundingEpochDigest, insertNewFundingOrigin, recordFundingDecision, type FundingEpochVerifier } from "../src/lib/agent/runtime/runtime-funding-origin";
import { setFundingFixtureResolverForTests } from "../src/lib/agent/runtime/runtime-funding-context";
import { estimateFrozenFen } from "../src/lib/money";
import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync, spawn } from "node:child_process";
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
let hashRunSpecRecords:typeof import("../src/lib/agent/runtime/run-spec").hashRunSpecRecords;
let claim:typeof import("../src/app/api/internal/a1/grants/[dispatchId]/claim/route").POST;
let closingSeal:typeof claim,modelRegister:typeof claim,modelBootstrap:typeof claim,renew:typeof claim,status:typeof claim,bootstrap:typeof claim,admit:typeof claim,report:typeof claim,execAdmit:typeof claim,execReport:typeof claim;
const key=generateKeyPairSync("ec",{namedCurve:"prime256v1"}),pub=key.publicKey.export({type:"spki",format:"pem"}).toString(),priv=key.privateKey.export({type:"pkcs8",format:"pem"}).toString();
const outcomePair=generateKeyPairSync("ed25519"); const sha=(s:string|Buffer)=>createHash("sha256").update(s).digest("hex"),outcomeFingerprint=sha(outcomePair.publicKey.export({type:"spki",format:"der"}));
const modelConfig={enabled:true,model:"test-model",rateVersion:"v1",rateSource:"synthetic-test",inputMicrofenPerMillion:1,outputMicrofenPerMillion:1,promptValidatorId:"validator1",contextSource:"synthetic-test",validUntil:"2099-01-01T00:00:00.000Z",maxCostMicrofen:2,maxRequests:2,maxPromptTokens:1,maxCompletionTokens:1};
const dockerConfig={schema:1,executorSelector:"a1-broker-docker-v1",policyVersion:"a1-docker-policy-candidate-v1",outputPolicyVersion:"a1-output-policy-candidate-v1",image:`fixture.invalid/image@sha256:${"a".repeat(64)}`,resources:{total_memory_mib:256,controller_memory_mib:32,payload_memory_mib:224,total_cpu_millis:1000,controller_cpu_millis:100,payload_cpu_millis:900,cumulative_cpu_millis:10000,pids:64,scratch_mib:64,wall_seconds:10}};
before(async()=>{
 const {DatabaseSync}=await import("node:sqlite");new DatabaseSync(dbFile).close();
 execFileSync(process.execPath,[resolve("node_modules/prisma/build/index.js"),"db","push","--skip-generate"],{env:process.env,stdio:"pipe"});
 const db=new DatabaseSync(dbFile);try{
 db.exec("BEGIN IMMEDIATE");
 for(const table of ["AgentExecutionGrant","RuntimeExecutionProvenance","RuntimeBillingCloseEvidence","RuntimeBillingCloseIntent","RuntimeFundingDecision","RuntimeFundingOrigin","RuntimeFundingEpoch","RuntimePrestartFailureFence"]){assert.equal(Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()!.n),0);db.exec(`DROP TABLE ${table}`);}
 for(const file of ["20261102_a1_execution_grant.sql","20261102_a1_closing_seal.sql","20261102_runtime_execution_provenance.sql","20261102_runtime_billing_close_intent.sql","20261102_runtime_execution_outcome.sql","20261102_a1_runtime_principal.sql","20261102_a1_guardian_bootstrap.sql","20261102_a1_effect_admission.sql","20261102_a1_started_effect.sql","20261102_a1_exec_admission.sql","20261102_a1_model_registration.sql","20261102_runtime_funding_origin.sql"])db.exec(readFileSync(resolve("prisma/sql",file),"utf8"));
 installPrestartFenceFixture(db); db.exec(readFileSync(resolve("prisma/sql/20261103_a1_model_request.sql"),"utf8"));
 const producer=await import("../src/lib/agent/runtime/a1-model-producer-policy");db.exec(producer.MODEL_PRODUCER_POLICY_DDL);for(const trigger of producer.MODEL_PRODUCER_POLICY_TRIGGERS)db.exec(trigger);
 db.exec(readFileSync(resolve("prisma/sql/20261103_a1_runtime_outcome_registry.sql"),"utf8").replace("BEGIN IMMEDIATE;","").replace("COMMIT;",""));
 db.prepare("INSERT INTO A1RuntimeOutcomeKey VALUES(?,?,?,?,?,?,?,?)").run("synthetic-outcome-key","isolated-test-deployment","synthetic-executor",outcomePair.publicKey.export({type:"spki",format:"pem"}).toString(),outcomeFingerprint,"active",1,Date.parse("2099-01-01"));
 db.exec("COMMIT");}finally{db.close();}
 setFundingFixtureResolverForTests(async identity=>({epochId:`fixture-${identity.userId}`,options:{testOnlyVerifier:fixtureVerifier}}));
 ({prisma}=await import("../src/lib/db"));authority=await import("../src/lib/agent/runtime/a1-grant-authority");model=await import("../src/lib/agent/runtime/a1-model-policy");policy=await import("../src/lib/agent/runtime/a1-execution-policy-snapshot");({hashRunSpecRecords}=await import("../src/lib/agent/runtime/run-spec"));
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
 const plan={id:`rs_${randomUUID().replace(/-/g,"")}`,userId,projectId,pipelineId:"biogenius-v1",paramsJson:JSON.stringify(params),cpus:1,memMb:256,timeSec:10,sampleCount:1};
 const spec={specId:plan.id,projectId:plan.projectId,pipelineId:plan.pipelineId,params,cpus:1,memMb:256,timeSec:10,sampleCount:1} as import("../src/lib/agent/runtime/run-spec").RunSpec;
 const inputHash=hashRunSpecRecords(spec,[]),binding={runId,revisionId,userId,projectId,revision:1,inputHash};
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
 const ticket=signExecutionTicket(ticketPayload,priv);return {runId,userId,projectId,revisionId,principalId,deploymentId,nodeLease,bearer,grant,holder,requestDigest,ticket,ticketPayload,billId,jobId,epochId};
}
type Fixture=Awaited<ReturnType<typeof seed>>;
function request(f:Fixture,operation:"closing-seal"|"model-register"|"model-bootstrap"|"claim"|"renew"|"status"|"bootstrap"|"effect-admit"|"fence-report",changes:Record<string,unknown>={},headers:Record<string,string>={}){
 return new Request(`http://localhost/api/internal/a1/grants/${f.grant.dispatchId}/${operation}`,{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${f.bearer}`,...headers},body:JSON.stringify({...f.holder,requestDigest:f.requestDigest,...((operation==="claim"||operation==="bootstrap")?{ticket:f.ticket}:{}),...changes})});
}
const context=(f:Fixture)=>({params:Promise.resolve({dispatchId:f.grant.dispatchId})});
async function state(f:Fixture){return (await prisma.$queryRawUnsafe<Array<{state:string;leaseUntil:bigint|null}>>("SELECT state,leaseUntil FROM AgentExecutionGrant WHERE runId=?",f.runId))[0];}
const canon=(v:any):string=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?`[${v.map(canon).join(",")}]`:`{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`;
const registry=new Map([["synthetic-outcome-key",{pem:outcomePair.publicKey.export({type:"spki",format:"pem"}).toString(),deploymentId:"isolated-test-deployment",signerId:"synthetic-executor",status:"active" as const,notBeforeMs:1,notAfterMs:Date.parse("2099-01-01")}]]);
async function setupModel(){
 const f=await seed(),g={guardianGeneration:sha(`g${f.runId}`),storageGeneration:sha(`s${f.runId}`)};
 assert.equal((await bootstrap(request(f,"bootstrap",g),context(f))).status,200);
 const response=await modelBootstrap(request(f,"model-bootstrap",g),context(f));assert.equal(response.status,200);const projection=await response.json();
 const {expectedModelRegistration}=await import("../src/lib/agent/runtime/a1-model-registration-store");
 const {MODEL_REGISTER_FIELDS}=await import("../src/lib/agent/runtime/a1-model-register");
 const expected=expectedModelRegistration(projection);const command=Object.fromEntries(MODEL_REGISTER_FIELDS.map(k=>[k,expected[k]]));
 assert.equal((await modelRegister(request(f,"model-register",{...g,...command}),context(f))).status,200);
 const vector=JSON.parse(Buffer.from(readFileSync(resolve("tests/fixtures/a1-model-evidence-v1-allocation.b64"),"ascii"),"base64").toString());
 const e=JSON.parse(vector.canonicalEnvelopeUtf8),i=e.identity,modelRow=await prisma.agentModelApproval.findUniqueOrThrow({where:{runId:f.runId}});
 e.deploymentId=f.deploymentId;e.signerId="synthetic-executor";e.kid="synthetic-outcome-key";e.issuedAtMs=Date.now();
 i.binding=projection.binding;i.bindingDigest=projection.bindingDigest;i.registrationDigest=expected.registrationDigest;i.deploymentPin=projection.deploymentPin;
 i.policyPin={namespace:"model-routing",key:"a1-platform-model-policy",configVersion:modelRow.configVersion,configHash:modelRow.configHash,modelPolicyHash:modelRow.policyHash};
 i.model=modelConfig.model;i.promptCeiling.validatorId=modelConfig.promptValidatorId;i.promptCeiling.tokens=1;i.completionLimit=1;
 i.requestId=sha(`request-${f.runId}`);i.operationId=sha(`operation-${f.runId}`);
 e.journal.storageGeneration=g.storageGeneration;e.facts.allocation.fact.storageGeneration=g.storageGeneration;e.facts.registrationDigest=expected.registrationDigest;
 const token=(modify?:(e:any)=>void)=>{const x=structuredClone(e);modify?.(x);const id=x.identity;const prepared={schema:1,bindingDigest:id.bindingDigest,registrationDigest:id.registrationDigest,policyPin:id.policyPin,deploymentPin:id.deploymentPin,inputBodySha256:id.inputBodySha256,providerBodySha256:id.providerBodySha256,model:id.model,providerProfileDigest:id.deploymentPin.providerProfileDigest,promptCeiling:id.promptCeiling,completionLimit:id.completionLimit};id.modelRequestDigest=sha(`a1-model-request-v1\n${canon(prepared)}`);x.identityDigest=sha(canon(id));x.facts.allocation.identityDigest=x.identityDigest;const prefix=`a1-model-evidence-v1.${Buffer.from(canon(x)).toString("base64url")}`;return `${prefix}.${sign(null,Buffer.from(prefix),outcomePair.privateKey).toString("base64url")}`;};
 return {f,token,projection,e};
}
test("real funded claimed SQLite admission, replay, and adversarial proof checks",async()=>{
 const {f,token}=await setupModel();const {admitModelRequest}=await import("../src/lib/agent/runtime/a1-model-request-admission");
 const call=(allocationProofToken:string)=>admitModelRequest({dispatchId:f.grant.dispatchId,bearer:f.bearer,allocationProofToken});
 await assert.rejects(call(token(e=>{e.identity.promptCeiling.tokens=2;})),/model_admission_policy_invalid/);
 await assert.rejects(call(token(e=>{e.identity.model="wrong";})),/model_admission_policy_invalid/);
 await assert.rejects(call(token(e=>{e.facts.precedingDeliveryProofId=sha("wrong");})),/sequence_unsupported/);
 await assert.rejects(call(token(e=>{e.facts.allocation.fact.storageGeneration=sha("wrong");})),/journal_binding_invalid|model_admission_binding_invalid/);
 await assert.rejects(call(token(e=>{e.facts.allocation.fact.journalInstanceId=sha("wrong");})),/journal_binding_invalid|model_admission_binding_invalid/);
 const clock=Date.now;let bumped=false;
 Date.now=()=>{const t=clock();if(new Error().stack?.includes("readGuardianModelBootstrap")){bumped=true;return t+500;}return t;};
 try{await assert.rejects(call(token()),/model_admission_clock_invalid/);assert.equal(bumped,true);}finally{Date.now=clock;}
 assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1ModelRequestAdmission")).length,0);
 const t=token(),a=await call(t),b=await call(t);assert.equal(a.action,"admit");assert.equal(b.action,"reconcile");assert.equal(a.deadlineMs,b.deadlineMs);assert.equal(a.identityDigest,b.identityDigest);assert.ok(a.serverNowMs<=a.deadlineMs);
 assert.deepEqual(Object.keys(a).sort(),["action","deadlineMs","identityDigest","operationId","requestId","schema","sequence","serverNowMs"].sort());
 const saved=await prisma.$queryRawUnsafe<Array<{admittedAtMs:bigint}>>("SELECT admittedAtMs FROM A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId);assert.equal(a.serverNowMs,Number(saved[0].admittedAtMs));
 bumped=false;Date.now=()=>{const t=clock();if(new Error().stack?.includes("readGuardianModelBootstrap")){bumped=true;return t+500;}return t;};
 try{await assert.rejects(call(t),/model_admission_clock_invalid/);assert.equal(bumped,true);}finally{Date.now=clock;}
 await assert.rejects(call(token(e=>{e.identity.requestId=sha("other");})),/model_admission_conflict/);
 await prisma.$executeRawUnsafe("UPDATE A1RuntimePrincipal SET status='revoked' WHERE id=?",f.principalId);
 await assert.rejects(call(t),/runtime_principal_denied/);
 await prisma.$executeRawUnsafe("UPDATE A1RuntimePrincipal SET status='active' WHERE id=?",f.principalId);
 await prisma.agentRun.update({where:{id:f.runId},data:{workerLeaseUntil:new Date(Date.now()-1)}});
 await assert.rejects(call(t),/model_admission_denied/);
 assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1ModelRequestAdmission")).length,1);
});
test("post-write deadline expiration rolls back the immutable admission",async()=>{
 const {f,token}=await setupModel();const {admitModelRequest}=await import("../src/lib/agent/runtime/a1-model-request-admission");
 const endLine=readFileSync(resolve("src/lib/agent/runtime/a1-model-request-admission.ts"),"utf8").split("\n").findIndex(line=>line.includes("const end=Date.now()"))+1;
 const clock=Date.now;let hit=false;Date.now=()=>{const t=clock();if(new Error().stack?.includes(`a1-model-request-admission.ts:${endLine}:`)){hit=true;return t+3000;}return t;};
 try{await assert.rejects(admitModelRequest({dispatchId:f.grant.dispatchId,bearer:f.bearer,allocationProofToken:token()}),/model_admission_expired/);assert.equal(hit,true);}finally{Date.now=clock;}
 const rows=await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId);assert.equal(rows.length,0);
});
test("closing seal blocks a formerly valid model holder",async()=>{
 const {f,token}=await setupModel();assert.equal((await closingSeal(request(f,"closing-seal",{reason:"guardian_stop"}),context(f))).status,200);
 const {admitModelRequest}=await import("../src/lib/agent/runtime/a1-model-request-admission");
 await assert.rejects(admitModelRequest({dispatchId:f.grant.dispatchId,bearer:f.bearer,allocationProofToken:token()}));
 assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId)).length,0);
});
test("writer lock contention crossing worker lease expiration cannot admit",async()=>{
 const {f,token}=await setupModel();const proof=token();
 const expiry=Date.now()+400;await prisma.agentRun.update({where:{id:f.runId},data:{workerLeaseUntil:new Date(expiry)}});
 const child=spawn(process.execPath,["-e",`const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);d.exec('BEGIN IMMEDIATE');console.log('locked');setTimeout(()=>{d.exec('COMMIT');d.close()},1200)`,dbFile],{stdio:["ignore","pipe","pipe"]});
 try{
  await new Promise<void>((resolve,reject)=>{child.once("error",reject);child.stdout.once("data",()=>resolve());child.once("exit",code=>{if(code)reject(Error(`lock child exited ${code}`));});});
  const {admitModelRequest}=await import("../src/lib/agent/runtime/a1-model-request-admission");
  await assert.rejects(admitModelRequest({dispatchId:f.grant.dispatchId,bearer:f.bearer,allocationProofToken:proof}),/model_admission_denied/);assert.ok(Date.now()>=expiry);
  assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId)).length,0);
 }finally{if(child.exitCode===null)await new Promise<void>(resolve=>child.once("exit",()=>resolve()));}
});
test("signed sequence 2 is rejected before and after sequence 1 without changing admission or funding",async()=>{
 const {f,token}=await setupModel();const {admitModelRequest}=await import("../src/lib/agent/runtime/a1-model-request-admission");
 const {verifyModelEvidence,authenticatedModelEvidence}=await import("../src/lib/agent/runtime/a1-model-evidence");
 const predecessor=sha("synthetic-predecessor"),projectionDigest=sha("synthetic-projection");
 const next=token(e=>{e.identity.sequence=2;e.identity.requestId=sha("sequence-two-request");e.identity.operationId=sha("sequence-two-operation");e.facts.allocation.previousCompletedProofId=predecessor;e.facts.precedingDeliveryProofId=predecessor;e.facts.precedingSettledProjectionDigest=projectionDigest;});
 const expected={deploymentId:f.deploymentId,signerId:"synthetic-executor",kid:"synthetic-outcome-key",keyFingerprint:outcomeFingerprint};
 const verified=authenticatedModelEvidence(verifyModelEvidence(next,registry,expected));assert.equal(verified.envelope.identity.sequence,2);assert.equal(verified.envelope.facts.allocation.previousCompletedProofId,predecessor);assert.equal(verified.envelope.facts.precedingDeliveryProofId,predecessor);assert.equal(verified.envelope.facts.precedingSettledProjectionDigest,projectionDigest);
 const call=(proof:string)=>admitModelRequest({dispatchId:f.grant.dispatchId,bearer:f.bearer,allocationProofToken:proof});
 const funding=async()=>{const bill=await prisma.taskBill.findUniqueOrThrow({where:{id:f.billId}});const wallet=await prisma.userWallet.findUniqueOrThrow({where:{userId:f.userId}});return {bill:bill.frozenFen,wallet:wallet.frozenFen};};
 const before=await funding();await assert.rejects(call(next),/model_admission_sequence_unsupported/);assert.deepEqual(await funding(),before);
 assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId)).length,0);
 await call(token());const prior=await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId);
 await assert.rejects(call(next),/model_admission_sequence_unsupported/);assert.deepEqual(await funding(),before);
 assert.deepEqual(await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId),prior);
});

test("synthetic producer policy permits only the accepted signed settled delivery chain",async()=>{
 const {f,token,projection}=await setupModel();const {admitModelRequest}=await import("../src/lib/agent/runtime/a1-model-request-admission");const {reportModelRequest}=await import("../src/lib/agent/runtime/a1-model-request-report");
 const {MODEL_PRODUCER_CONTRACT_HASH,MODEL_PRODUCER_JOURNAL_SUPPLEMENT_HASH}=await import("../src/lib/agent/runtime/a1-model-producer-policy");
 const {authenticatedModelEvidence,verifyModelEvidence}=await import("../src/lib/agent/runtime/a1-model-evidence");
 const expected={deploymentId:f.deploymentId,signerId:"synthetic-executor",kid:"synthetic-outcome-key",keyFingerprint:outcomeFingerprint};
 const call=(allocationProofToken:string)=>admitModelRequest({dispatchId:f.grant.dispatchId,bearer:f.bearer,allocationProofToken});
 const firstToken=token(), admitted=await call(firstToken), first=authenticatedModelEvidence(verifyModelEvidence(firstToken,registry,expected)).envelope, i=first.identity;
 const vectors=JSON.parse(Buffer.from(readFileSync(resolve("tests/fixtures/a1-model-evidence-v3-vectors.b64"),"ascii"),"base64").toString());
 const settled=JSON.parse(vectors.vectors[0].canonicalEnvelopeUtf8);settled.deploymentId=first.deploymentId;settled.signerId=first.signerId;settled.kid=first.kid;settled.issuedAtMs=Date.now();settled.identity=i;settled.identityDigest=first.identityDigest;
 const ref=(n:number)=>({...first.journal,eventSequence:first.journal.eventSequence+n,eventDigest:sha(`synthetic-event-${n}`),previousEventDigest:n===1?first.journal.eventDigest:sha(`synthetic-event-${n-1}`)});settled.journal=ref(3);
 const l=settled.facts.ledger;l.registrationDigest=i.registrationDigest;l.bindingDigest=i.bindingDigest;l.ledgerInstanceId=i.deploymentPin.ledgerInstanceId;Object.assign(l.call,{runId:i.binding.runId,revision:String(i.binding.revision),requestId:i.requestId,payloadDigest:i.providerBodySha256,promptCeiling:i.promptCeiling.tokens,completionLimit:i.completionLimit,responseBytes:10});
 settled.facts.sending.identityDigest=first.identityDigest;settled.facts.sending.admissionDigest=sha(canon(admitted));settled.facts.sending.fact=ref(1);
 settled.facts.delivery={schema:1,identityDigest:first.identityDigest,responseSha256:l.call.responseSha256,responseBytes:10,offerFact:ref(2),receiptFact:ref(3),nonceSha256:sha("nonce"),receiptDigest:sha("receipt"),controllerSessionId:sha("session"),offerAttempts:1,state:"received_no_replay"};settled.facts.quarantine=null;
 const signProof=(x:any)=>{const prefix=`a1-model-evidence-v1.${Buffer.from(canon(x)).toString("base64url")}`;return `${prefix}.${sign(null,Buffer.from(prefix),outcomePair.privateKey).toString("base64url")}`;};
 const adapter={transaction:(fn:any)=>authority.withPrismaGrantAuthority((tx:any)=>fn(tx))};
 const reportProof=async(x:any)=>{const proof=signProof(x);const result=await reportModelRequest(adapter as any,f.grant.dispatchId,f.bearer,{...f.holder,requestDigest:f.requestDigest,guardianGeneration:i.binding.guardianGeneration,storageGeneration:i.binding.storageGeneration,identityDigest:first.identityDigest,sequence:1,requestId:i.requestId,operationId:i.operationId,variant:"settled",proof});return {proof,result};};
 const missingSending=structuredClone(settled);missingSending.facts.sending=null;await assert.rejects(reportProof(missingSending));
 const pending=structuredClone(settled);pending.facts.delivery=null;const pendingReport=await reportProof(pending);
 const good=await reportProof(settled), id=good.result.proofId, ledgerDigest=sha(canon(l));
 const next=(changes?:(x:any)=>void)=>token(x=>{x.identity.sequence=2;x.identity.requestId=sha(`seq2-request-${f.runId}`);x.identity.operationId=sha(`seq2-operation-${f.runId}`);x.journal=ref(4);x.facts.allocation.fact=ref(4);x.facts.allocation.previousCompletedProofId=id;x.facts.precedingDeliveryProofId=id;x.facts.precedingSettledProjectionDigest=ledgerDigest;changes?.(x);});
 await assert.rejects(call(next()),/model_producer_policy_denied/);
 await prisma.$executeRawUnsafe("INSERT INTO main.A1ModelEvidenceProducerPolicy VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",f.grant.dispatchId,f.principalId,f.runId,f.revisionId,f.userId,f.projectId,i.binding.guardianGeneration,first.journal.journalInstanceId,i.binding.storageGeneration,i.deploymentPin.ledgerSchemaId,i.deploymentPin.ledgerInstanceId,expected.kid,expected.deploymentId,expected.signerId,i.bindingDigest,i.registrationDigest,outcomeFingerprint,MODEL_PRODUCER_CONTRACT_HASH,MODEL_PRODUCER_JOURNAL_SUPPLEMENT_HASH,sha("synthetic-release-only"),"a1-model-evidence-v1",1,"active");
 const originalTransaction=prisma.$transaction.bind(prisma);
 try{
  for(const bad of [null,42,"not-a-sha256"]){
   let intercepted=false;
   (prisma as any).$transaction=(callback:any,...options:any[])=>originalTransaction(async(client:any)=>callback(new Proxy(client,{get(target,property){if(property==="$queryRawUnsafe")return async(sql:string,...values:any[])=>{const result=await target.$queryRawUnsafe(sql,...values);if(sql==="SELECT releaseManifestHash FROM main.A1ModelEvidenceProducerPolicy WHERE dispatchId=?"){intercepted=true;return [{releaseManifestHash:bad}];}return result;};return Reflect.get(target,property);}})),...options as []);
   await assert.rejects(call(next()),/model_producer_policy_denied/);assert.equal(intercepted,true);
  }
 }finally{(prisma as any).$transaction=originalTransaction;}
 await assert.rejects(call(next(x=>{x.facts.precedingDeliveryProofId=sha("other-proof");})),/sequence_unsupported/);
 await assert.rejects(call(next(x=>{x.facts.allocation.previousCompletedProofId=pendingReport.result.proofId;x.facts.precedingDeliveryProofId=pendingReport.result.proofId;})),/sequence_unsupported/);
 await assert.rejects(call(next(x=>{x.facts.precedingSettledProjectionDigest=sha("different-ledger");})),/sequence_unsupported/);
 await assert.rejects(call(next(x=>{x.identity.sequence=3;})),/sequence_unsupported|policy_invalid/);
 await assert.rejects(call(next(x=>{x.journal.journalInstanceId=sha("other-journal");x.facts.allocation.fact.journalInstanceId=x.journal.journalInstanceId;})),/sequence_unsupported/);
 await assert.rejects(call(next(x=>{x.identity.binding.storageGeneration=sha("other-generation");x.journal.storageGeneration=x.identity.binding.storageGeneration;x.facts.allocation.fact.storageGeneration=x.identity.binding.storageGeneration;})));
 const invalid=next().split(".");invalid[2]=Buffer.alloc(64).toString("base64url");await assert.rejects(call(invalid.join(".")),/signature_invalid/);
 await prisma.$executeRawUnsafe("UPDATE main.A1RuntimePrincipal SET status='revoked' WHERE id=?",f.principalId);await assert.rejects(call(next()),/runtime_principal_denied/);await prisma.$executeRawUnsafe("UPDATE main.A1RuntimePrincipal SET status='active' WHERE id=?",f.principalId);
 const t=next(),a=await call(t);assert.equal(a.action,"admit");assert.equal(a.sequence,2);assert.equal((await call(t)).action,"reconcile");
 const child=spawn(process.execPath,["-e",`const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);d.exec('BEGIN IMMEDIATE');d.prepare("UPDATE A1ModelEvidenceProducerPolicy SET status='revoked' WHERE dispatchId=?").run(process.argv[2]);console.log('locked');setTimeout(()=>{d.exec('COMMIT');d.close()},500)`,dbFile,f.grant.dispatchId],{stdio:["ignore","pipe","pipe"]});
 try{await new Promise<void>((resolve,reject)=>{child.once("error",reject);child.stdout.once("data",()=>resolve());child.once("exit",code=>{if(code)reject(Error(`lock child exited ${code}`));});});await assert.rejects(call(t),/model_producer_policy_denied/);}finally{if(child.exitCode===null)await new Promise<void>(resolve=>child.once("exit",()=>resolve()));}
 const quarantined=structuredClone(settled);quarantined.facts.quarantine={schema:1,dispatchId:f.grant.dispatchId,identityDigest:first.identityDigest,reason:"delivery_ack_unknown",fact:first.journal,permanent:true};await reportProof(quarantined);await reportProof(settled);await assert.rejects(call(t),/model_admission_quarantined/);
});

test("missing registry schema fails closed and TEMP registry cannot replace main authority",async()=>{
 const {f,token}=await setupModel();const {admitModelRequest}=await import("../src/lib/agent/runtime/a1-model-request-admission");
 const call=()=>admitModelRequest({dispatchId:f.grant.dispatchId,bearer:f.bearer,allocationProofToken:token()});
 const {DatabaseSync}=await import("node:sqlite");const db=new DatabaseSync(dbFile);
 try{
  db.exec("DROP TABLE A1RuntimeOutcomeKey");
  await assert.rejects(call(),/runtime_outcome_registry_denied/);
  assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM main.A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId)).length,0);
 }finally{
  db.exec(readFileSync(resolve("prisma/sql/20261103_a1_runtime_outcome_registry.sql"),"utf8").replace("BEGIN IMMEDIATE;","").replace("COMMIT;",""));
  db.prepare("INSERT INTO A1RuntimeOutcomeKey VALUES(?,?,?,?,?,?,?,?)").run("synthetic-outcome-key","isolated-test-deployment","synthetic-executor",outcomePair.publicKey.export({type:"spki",format:"pem"}).toString(),outcomeFingerprint,"active",1,Date.parse("2099-01-01"));db.close();
 }
 await prisma.$executeRawUnsafe("CREATE TEMP TABLE A1RuntimeOutcomeKey AS SELECT * FROM main.A1RuntimeOutcomeKey");
 try{
  await prisma.$executeRawUnsafe("UPDATE temp.A1RuntimeOutcomeKey SET status='revoked'");
  await assert.rejects(call(),/model_admission_temp_schema_denied/);
 }finally{await prisma.$executeRawUnsafe("DROP TABLE temp.A1RuntimeOutcomeKey");}
});
test("lowercase TEMP principal cannot revive revoked main principal",async()=>{
 const {f,token}=await setupModel();const {admitModelRequest}=await import("../src/lib/agent/runtime/a1-model-request-admission");
 await prisma.$executeRawUnsafe("CREATE TEMP TABLE a1runtimeprincipal AS SELECT * FROM main.A1RuntimePrincipal");
 try{
  await prisma.$executeRawUnsafe("UPDATE main.A1RuntimePrincipal SET status='revoked' WHERE id=?",f.principalId);
  await assert.rejects(admitModelRequest({dispatchId:f.grant.dispatchId,bearer:f.bearer,allocationProofToken:token()}),/model_admission_temp_schema_denied/);
  assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM main.A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId)).length,0);
 }finally{await prisma.$executeRawUnsafe("DROP TABLE temp.a1runtimeprincipal");}
});
test("delayed second registry SELECT crosses deadline and rolls back",async()=>{
 const {f,token}=await setupModel();const {admitModelRequest}=await import("../src/lib/agent/runtime/a1-model-request-admission");
 const original=prisma.$transaction.bind(prisma);let reads=0;
 (prisma as any).$transaction=(callback:any,...options:any[])=>original(async (client:any)=>callback(new Proxy(client,{get(target,property){if(property==="$queryRawUnsafe")return async (sql:string,...values:any[])=>{const result=await target.$queryRawUnsafe(sql,...values);if(sql.includes("SELECT * FROM main.A1RuntimeOutcomeKey")&&++reads===2)await new Promise(resolve=>setTimeout(resolve,2100));return result;};return Reflect.get(target,property);}})),...options as []);
 try{
  await assert.rejects(admitModelRequest({dispatchId:f.grant.dispatchId,bearer:f.bearer,allocationProofToken:token()}),/model_admission_expired/);
  assert.equal(reads,2);
 }finally{(prisma as any).$transaction=original;}
 assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM main.A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId)).length,0);
});
test("registry retirement and revocation under writer contention prevent admission",async()=>{
 const {f,token}=await setupModel();const proof=token();const {admitModelRequest}=await import("../src/lib/agent/runtime/a1-model-request-admission");
 const call=()=>admitModelRequest({dispatchId:f.grant.dispatchId,bearer:f.bearer,allocationProofToken:proof});
 const child=spawn(process.execPath,["-e",`const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(process.argv[1]);d.exec("BEGIN IMMEDIATE; UPDATE A1RuntimeOutcomeKey SET status='retired'");console.log('locked');setTimeout(()=>{d.exec('COMMIT');d.close()},700)`,dbFile],{stdio:["ignore","pipe","pipe"]});
 try{
  await new Promise<void>((resolve,reject)=>{child.once("error",reject);child.stdout.once("data",()=>resolve());child.once("exit",code=>{if(code)reject(Error(`lock child exited ${code}`));});});
  await assert.rejects(call(),/runtime_outcome_registry_denied/);
  assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM main.A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId)).length,0);
 }finally{if(child.exitCode===null)await new Promise<void>(resolve=>child.once("exit",()=>resolve()));}
 await prisma.$executeRawUnsafe("UPDATE main.A1RuntimeOutcomeKey SET status='revoked' WHERE kid='synthetic-outcome-key'");
 await assert.rejects(call(),/runtime_outcome_registry_denied/);
 assert.equal((await prisma.$queryRawUnsafe<unknown[]>("SELECT * FROM main.A1ModelRequestAdmission WHERE dispatchId=?",f.grant.dispatchId)).length,0);
});
