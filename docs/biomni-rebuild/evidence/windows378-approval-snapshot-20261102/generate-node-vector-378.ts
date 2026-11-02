import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {freezeExecutionPolicySnapshot,readFrozenExecutionPolicySnapshot,validateCandidateDockerPolicy,type CandidateDockerPolicy,type FrozenExecutionPolicySnapshot} from "D:/BioAgent-approval-freeze-20261102/src/lib/agent/runtime/a1-execution-policy-snapshot";
import type {GrantSql,ReadApprovedManifest} from "D:/BioAgent-approval-freeze-20261102/src/lib/agent/runtime/a1-execution-grant-store";
import {verifyA1ModelPolicy} from "D:/BioAgent-approval-freeze-20261102/tests/fixtures/a1-resolver-baseline-helpers";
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


const f=fixture(); f.freeze().then(s=>{process.stdout.write(JSON.stringify(s));f.db.close()}).catch(e=>{process.stderr.write(String(e));process.exitCode=1});
