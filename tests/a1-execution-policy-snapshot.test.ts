import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {freezeExecutionPolicySnapshot,readFrozenExecutionPolicySnapshot,validateCandidateDockerPolicy,type CandidateDockerPolicy,type FrozenExecutionPolicySnapshot} from "../src/lib/agent/runtime/a1-execution-policy-snapshot";
import type {GrantSql,ReadApprovedManifest} from "../src/lib/agent/runtime/a1-execution-grant-store";
import {verifyA1ModelPolicy} from "./fixtures/a1-resolver-baseline-helpers";
type Value=string|number|bigint|null;
interface Db {exec(sql:string):void;close():void;prepare(sql:string):{setReadBigInts(enabled:boolean):void;run(...v:Value[]):{changes:number|bigint};all(...v:Value[]):Record<string,Value>[];get(...v:Value[]):Record<string,Value>|undefined}}
const {DatabaseSync}=createRequire(import.meta.url)("node:sqlite") as {DatabaseSync:new(path:string)=>Db};
const hash=(s:string)=>createHash("sha256").update(s,"utf8").digest("hex");
const sha="a".repeat(64),binding={runId:"run1",revisionId:"rev1",revision:1,userId:"user1",projectId:"project1",inputHash:sha};
const policy:CandidateDockerPolicy={schema:1,executorSelector:"a1-broker-docker-v1",policyVersion:"a1-docker-policy-candidate-v1",outputPolicyVersion:"a1-output-policy-candidate-v1",
  image:`fixture.invalid/synthetic-only@sha256:${sha}`,resources:{total_memory_mib:512,controller_memory_mib:64,payload_memory_mib:448,total_cpu_millis:2000,controller_cpu_millis:200,payload_cpu_millis:1800,cumulative_cpu_millis:60000,pids:64,scratch_mib:64,wall_seconds:30}};
const originalPlan=' {"cpus":2,"memMb":512,"timeSec":30,"sampleCount":1,"params":{"execution":"a1","outputFiles":["result.tsv"],"label":"细胞🧬","threshold":1e-7}}\n';
const originalBudget='{"cpuSeconds":60,"memoryMb":512,"maxToolCalls":2,"maxCostFen":1e2}';
function fixture(){
  const dir=mkdtempSync(join(tmpdir(),"bioagent-policy-test-")),db=new DatabaseSync(join(dir,"owned.sqlite"));
  db.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,approvedPlanRevisionId TEXT,inputHash TEXT,status TEXT,cancelRequestedAt INTEGER);
    CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,revision INTEGER,planJson TEXT,budgetJson TEXT,inputHash TEXT,status TEXT,approvedByUserId TEXT,approvedAt INTEGER);
    CREATE TABLE AgentModelApproval(runId TEXT PRIMARY KEY,revisionId TEXT,revision INTEGER,userId TEXT,projectId TEXT,inputHash TEXT,configVersion INTEGER,configHash TEXT,policyJson TEXT,policyHash TEXT);
    CREATE TABLE PlatformConfig(namespace TEXT,key TEXT,version INTEGER,valueJson TEXT);
    CREATE TABLE AgentRunEvent(runId TEXT,type TEXT,payloadJson TEXT);`);
  db.prepare("INSERT INTO AgentRun VALUES(?,?,?,?,?,?,NULL)").run(binding.runId,binding.userId,binding.projectId,binding.revisionId,sha,"approving");
  db.prepare("INSERT INTO AgentPlanRevision VALUES(?,?,?,?,?,?,?,?,?)").run(binding.revisionId,binding.runId,1,originalPlan,originalBudget,sha,"approved",binding.userId,1);
  const model={enabled:true,model:"fixture-model",rateVersion:"v1",rateSource:"fixture",inputMicrofenPerMillion:1,outputMicrofenPerMillion:1,promptValidatorId:"v1",contextSource:"fixture",validUntil:"2099-01-01T00:00:00.000Z",maxCostMicrofen:2,maxRequests:1,maxPromptTokens:1,maxCompletionTokens:1};
  const modelJson=JSON.stringify({schemaVersion:1,payer:"platform",...binding,configNamespace:"model-routing",configKey:"a1-platform-model-policy",configVersion:1,configHash:sha,policy:model});
  db.prepare("INSERT INTO AgentModelApproval VALUES(?,?,?,?,?,?,?,?,?,?)").run(binding.runId,binding.revisionId,1,binding.userId,binding.projectId,sha,1,sha,modelJson,hash(modelJson));
  db.prepare("INSERT INTO PlatformConfig VALUES(?,?,?,?)").run("a1-execution","docker-policy",1,JSON.stringify(policy));
  const tx:GrantSql={execute:async(s,...v)=>Number(db.prepare(s).run(...v).changes),query:async<T>(s:string,...v:(string|number|null)[])=>{const statement=db.prepare(s);statement.setReadBigInts(true);return statement.all(...v) as T[];}};
  const atomic=async<T>(fn:()=>Promise<T>)=>{db.exec("BEGIN IMMEDIATE");try{const v=await fn();db.exec("COMMIT");return v;}catch(e){db.exec("ROLLBACK");throw e;}};
  const input={...binding,planJson:originalPlan,budgetJson:originalBudget};
  const authority:Parameters<ReadApprovedManifest>[1]={...input,status:"queued",approvedPlanRevisionId:binding.revisionId,cancelRequestedAt:null,workerLeaseToken:null,workerLeaseUntil:null,revisionStatus:"approved",approvedByUserId:binding.userId,approvedAt:1};
  const freeze=()=>atomic(()=>freezeExecutionPolicySnapshot(tx,input,verifyA1ModelPolicy));
  const save=(snapshot:FrozenExecutionPolicySnapshot)=>db.prepare("INSERT INTO AgentRunEvent VALUES(?,?,?)").run(binding.runId,"approval_evidence",JSON.stringify({revision:1,inputHash:sha,approvedByUserId:binding.userId,executionPolicy:snapshot}));
  return {db,tx,atomic,input,authority,freeze,save,close:()=>{db.close();rmSync(dir,{recursive:true});}};
}

test("freezes exact UTF8 Unicode/floating JSON bytes and binds bytes into execution digest",async()=>{
  const f=fixture();try{const s=await f.freeze();assert.equal(s.approvedPlanJson,originalPlan);assert.equal(s.approvedBudgetJson,originalBudget);
    assert.equal(s.planBytesSha256,hash(originalPlan));assert.equal(s.budgetBytesSha256,hash(originalBudget));
    assert.notEqual(s.planBytesSha256,hash(JSON.stringify(JSON.parse(originalPlan))));
    f.save(s);assert.deepEqual(await f.atomic(()=>readFrozenExecutionPolicySnapshot(f.tx,f.authority)),s);
    const normalized=JSON.stringify(JSON.parse(originalPlan));f.db.prepare("UPDATE AgentPlanRevision SET planJson=?").run(normalized);f.input.planJson=normalized;
    const second=await f.freeze();assert.equal(second.planDigest,s.planDigest);assert.notEqual(second.executionPolicyDigest,s.executionPolicyDigest);
  }finally{f.close();}
});
test("reviewed revision drift or missing config throws and rolls approval transaction back",async()=>{
  const f=fixture();try{
    await assert.rejects(f.atomic(async()=>{f.db.exec("DELETE FROM PlatformConfig; UPDATE AgentRun SET status='approving'");return freezeExecutionPolicySnapshot(f.tx,f.input,verifyA1ModelPolicy);}),/config_missing/);
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM PlatformConfig").get()!.n,1);
    for(const field of ["planJson","budgetJson"] as const){await assert.rejects(f.atomic(()=>freezeExecutionPolicySnapshot(f.tx,{...f.input,[field]:f.input[field]+" "},verifyA1ModelPolicy)),/approval_drift/);}
    f.db.exec("UPDATE AgentPlanRevision SET inputHash='changed'");await assert.rejects(f.freeze(),/approval_drift/);
  }finally{f.close();}
});
test("frozen reads survive config rotation/deletion but reject missing/duplicate/mutated evidence",async()=>{
  const f=fixture();try{const s=await f.freeze();await assert.rejects(f.atomic(()=>readFrozenExecutionPolicySnapshot(f.tx,f.authority)),/evidence_missing/);
    f.save(s);f.db.exec("UPDATE PlatformConfig SET version=2,valueJson='{}'");assert.deepEqual(await f.atomic(()=>readFrozenExecutionPolicySnapshot(f.tx,f.authority)),s);
    f.db.exec("DELETE FROM PlatformConfig");assert.deepEqual(await f.atomic(()=>readFrozenExecutionPolicySnapshot(f.tx,f.authority)),s);
    f.save(s);await assert.rejects(f.atomic(()=>readFrozenExecutionPolicySnapshot(f.tx,f.authority)),/evidence_missing_or_ambiguous/);
    f.db.exec("DELETE FROM AgentRunEvent");f.db.prepare("INSERT INTO AgentRunEvent VALUES(?,?,?)").run(binding.runId,"approval_evidence",JSON.stringify({revision:1,inputHash:sha,approvedByUserId:binding.userId}));
    await assert.rejects(f.atomic(()=>readFrozenExecutionPolicySnapshot(f.tx,f.authority)),/snapshot_missing/);
    f.db.exec("DELETE FROM AgentRunEvent");f.save({...s,approvedPlanJson:s.approvedPlanJson+" "});await assert.rejects(f.atomic(()=>readFrozenExecutionPolicySnapshot(f.tx,f.authority)),/snapshot_changed/);
  }finally{f.close();}
});
test("model freeze is required and complete identity/hash drift rejects",async()=>{
  for(const sql of ["DELETE FROM AgentModelApproval","UPDATE AgentModelApproval SET revision=2","UPDATE AgentModelApproval SET policyHash='bad'","UPDATE AgentModelApproval SET configHash='bad'"]){const f=fixture();try{f.db.exec(sql);await assert.rejects(f.freeze(),/model_|binding_invalid/);}finally{f.close();}}
});
test("strict config schema, positive safe version, pinned images and finite safe resource integers",async()=>{
  for(const version of [0,-1,1.5,Number.MAX_SAFE_INTEGER+1]){const f=fixture();try{f.db.prepare("UPDATE PlatformConfig SET version=?").run(version);await assert.rejects(f.freeze(),/integer_invalid/);}finally{f.close();}}
  for(const changed of [{...policy,enabled:true},{...policy,image:"image:latest"},{...policy,policyVersion:"future"},{...policy,outputPolicyVersion:"future"}])assert.throws(()=>validateCandidateDockerPolicy(changed,originalPlan,originalBudget),/fields_invalid|unsupported/);
  for(const key of Object.keys(policy.resources)){for(const bad of [0,-1,1.5,Infinity,Number.MAX_SAFE_INTEGER+1,true])assert.throws(()=>validateCandidateDockerPolicy({...policy,resources:{...policy.resources,[key]:bad}},originalPlan,originalBudget),/integer_invalid/);}
});
test("ResourceEnvelope aggregates and all approval caps are enforced",()=>{
  for(const change of [{controller_memory_mib:65},{controller_cpu_millis:201},{scratch_mib:449},{pids:4097},{wall_seconds:31},{cumulative_cpu_millis:60001},
    {total_memory_mib:513},{total_cpu_millis:2001}])assert.throws(()=>validateCandidateDockerPolicy({...policy,resources:{...policy.resources,...change}},originalPlan,originalBudget),/aggregate_exceeded|integer_invalid|resources_exceed_approval/);
  const maxPlan=JSON.stringify({cpus:256,memMb:131072,timeSec:604800,params:{execution:"a1",outputFiles:[]}}),maxBudget=JSON.stringify({cpuSeconds:154828800,memoryMb:131072,maxToolCalls:100,maxCostFen:0});
  assert.doesNotThrow(()=>validateCandidateDockerPolicy({...policy,resources:{total_memory_mib:131072,controller_memory_mib:16,payload_memory_mib:131056,total_cpu_millis:256000,controller_cpu_millis:1,payload_cpu_millis:255999,cumulative_cpu_millis:604800000,pids:4096,scratch_mib:131056,wall_seconds:604800}},maxPlan,maxBudget));
  const huge=JSON.stringify({cpus:Number.MAX_SAFE_INTEGER,memMb:512,timeSec:Number.MAX_SAFE_INTEGER,params:{execution:"a1",outputFiles:[]}});
  assert.throws(()=>validateCandidateDockerPolicy(policy,huge,JSON.stringify({cpuSeconds:Number.MAX_SAFE_INTEGER,memoryMb:512,maxToolCalls:1,maxCostFen:0})),/approved_budget_invalid/);
});
test("candidate executor outputs enforce 128/no dots traversal/lowercase extensions/16 fixed byte limits",async()=>{
  const plan=JSON.parse(originalPlan);for(const names of [["a..csv"],["x.CSV"],["CON.txt"],["a".repeat(125)+".txt"],Array.from({length:17},(_,i)=>`x${i}.txt`)]){
    plan.params.outputFiles=names;assert.throws(()=>validateCandidateDockerPolicy(policy,JSON.stringify(plan),originalBudget),/outputs_invalid/);
  }
  plan.params.outputFiles=["a".repeat(124)+".txt"];assert.doesNotThrow(()=>validateCandidateDockerPolicy(policy,JSON.stringify(plan),originalBudget));
  const f=fixture();try{const s=await f.freeze();assert.deepEqual(JSON.parse(s.executionPolicyJson).outputLimits,{maxFiles:16,maxFileBytes:16777216,maxTotalBytes:33554432,maxNameLength:128});}finally{f.close();}
});
