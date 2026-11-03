import { installPrestartFenceFixture } from "./fixtures/prestart-fence-setup";
import { CLOSING_SEAL_DDL,CLOSING_SEAL_TRIGGERS } from "../src/lib/agent/runtime/a1-closing-seal-schema";
import { PROVENANCE_DDL, PROVENANCE_TRIGGERS } from "../src/lib/agent/runtime/runtime-execution-provenance";
import { CLOSE_EVIDENCE_DDL, CLOSE_INTENT_DDL, CLOSE_INDEX_DDLS } from "../src/lib/agent/runtime/runtime-billing-close-intent";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync,rmSync,readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApprovedContentResolver,approvedRecordDigest,type ResolverDependencies,type ApprovedExecutionSnapshot } from "../src/lib/agent/runtime/a1-approved-content-resolver";
import { ExecutionGrantStore,EXECUTION_GRANT_SQLITE_DDL,type GrantSql,type GrantDatabase } from "../src/lib/agent/runtime/a1-execution-grant-store";
import { hashPlanInputRecords, verifyA1ModelPolicy } from "./fixtures/a1-resolver-baseline-helpers";

type Value=string|number|bigint|null;
interface Sqlite {exec(sql:string):void;close():void;prepare(sql:string):{run(...v:Value[]):{changes:number|bigint};all(...v:Value[]):Record<string,Value>[];get(...v:Value[]):Record<string,Value>|undefined}}
const require=createRequire(import.meta.url);
const {DatabaseSync}=require("node:sqlite") as {DatabaseSync:new(path:string)=>Sqlite};
const helpers:Pick<ResolverDependencies,"hashPlanInputRecords"|"verifyA1ModelPolicy">={hashPlanInputRecords,verifyA1ModelPolicy};
const sha="a".repeat(64),b={runId:"run1",revisionId:"rev1",userId:"user1",projectId:"project1"};
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");

test("pinned baseline fixture integrity (does not assert current production equivalence)",()=>{
  const text=readFileSync(new URL("./fixtures/a1-resolver-baseline-helpers.ts",import.meta.url),"utf8").replaceAll("\r\n","\n");
  const p=JSON.parse(readFileSync(new URL("./fixtures/a1-resolver-baseline-helpers.provenance.json",import.meta.url),"utf8")) as {
    baselineCommit:string;fixtureLfSha256:string;sources:Array<{gitBlobSha1:string}>;segments:Array<{name:string;lfSha256:string}>;
  };
  assert.equal(p.baselineCommit,"dcb3d65949c0f382ced0c4782e251076d39a4155");
  assert.deepEqual(p.sources.map(s=>s.gitBlobSha1),["19c36041035f449465211791c0807778fd89fe0e","113f42beaea5238ee8d97e51c7a20e6fe41b70b3"]);
  assert.equal(p.fixtureLfSha256,"e0e66ea2d81abe11561e87e2ce35654b95c9a0f7e27e63d19a4567a31858071a");
  assert.equal(hash(text),p.fixtureLfSha256);
  for(const segment of p.segments){
    const begin=`// BEGIN ${segment.name}\n`,end=`\n// END ${segment.name}\n`;
    assert.ok(text.includes(begin)&&text.includes(end));
    assert.equal(hash(text.slice(text.indexOf(begin)+begin.length,text.indexOf(end))),segment.lfSha256);
  }
});

function fixture() {
  const dir=mkdtempSync(join(tmpdir(),"bioagent-resolver-test-")),db=new DatabaseSync(join(dir,"owned.sqlite"));
  db.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,approvedPlanRevisionId TEXT,cancelRequestedAt INTEGER,workerLeaseToken TEXT,workerLeaseUntil INTEGER,inputHash TEXT,planId TEXT,billingJobId TEXT);
  CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,status TEXT,approvedByUserId TEXT,approvedAt INTEGER,planJson TEXT,budgetJson TEXT,inputHash TEXT,revision INTEGER);
  CREATE TABLE Job(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,adapter TEXT,externalId TEXT);
  CREATE TABLE TaskBill(id TEXT PRIMARY KEY,jobId TEXT,userId TEXT);
  INSERT INTO Job VALUES('job1','user1','project1','agent-runtime','agent-runtime:run1');
  INSERT INTO TaskBill VALUES('bill1','job1','user1');
  CREATE TABLE Project(id TEXT PRIMARY KEY,userId TEXT);
  CREATE TABLE AnalysisPlan(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,pipelineId TEXT,paramsJson TEXT,cpus INTEGER,memMb INTEGER,timeSec INTEGER,sampleCount INTEGER);
  CREATE TABLE ProjectFile(id TEXT PRIMARY KEY,projectId TEXT,name TEXT,kind TEXT,relPath TEXT,size INTEGER,sha256 TEXT);
  CREATE TABLE AgentRunEvent(runId TEXT,seq INTEGER,type TEXT,payloadJson TEXT);
  CREATE TABLE AgentModelApproval(runId TEXT PRIMARY KEY,revisionId TEXT,revision INTEGER,userId TEXT,projectId TEXT,inputHash TEXT,configVersion INTEGER,configHash TEXT,policyJson TEXT,policyHash TEXT);
  CREATE TABLE FixtureExecutionSnapshot(runId TEXT PRIMARY KEY,json TEXT);`);
  db.exec(EXECUTION_GRANT_SQLITE_DDL); db.exec(CLOSING_SEAL_DDL); for(const sql of CLOSING_SEAL_TRIGGERS) db.exec(sql); db.exec(CLOSE_EVIDENCE_DDL); db.exec(CLOSE_INTENT_DDL); for(const ddl of CLOSE_INDEX_DDLS) db.exec(ddl);
  db.exec(PROVENANCE_DDL); for(const ddl of PROVENANCE_TRIGGERS) db.exec(ddl);
  installPrestartFenceFixture(db);
  const params={execution:"a1",inputFileIds:["file2","file1"],outputFiles:["result.tsv"]};
  const plan={planId:"plan1",pipelineId:"a1",params,cpus:1,memMb:256,timeSec:10,sampleCount:1};
  const inputPlan={id:"plan1",projectId:b.projectId,pipelineId:"a1",paramsJson:JSON.stringify(params),cpus:1,memMb:256,timeSec:10,sampleCount:1};
  const files=["file1","file2"].map(id=>({id,name:`${id}.txt`,kind:"text",relPath:`uploads/${id}`,size:BigInt(5),sha256:sha}));
  const inputHash=helpers.hashPlanInputRecords(inputPlan,files),binding={...b,revision:1,inputHash};
  const budget={cpuSeconds:10,memoryMb:256,maxToolCalls:2,maxCostFen:10};
  // This run is created under the new protocol; legacy runs remain unmarked.
  db.exec("BEGIN IMMEDIATE");
  db.prepare("INSERT INTO AgentRun VALUES(?,?,?,?,?,NULL,?,?,?,?,'job1')").run(b.runId,b.userId,b.projectId,"running",b.revisionId,"dispatch",900000,inputHash,"plan1");
  db.prepare("INSERT INTO AgentPlanRevision VALUES(?,?,?,?,?,?,?,?,?)").run(b.revisionId,b.runId,"approved",b.userId,1,JSON.stringify(plan),JSON.stringify(budget),inputHash,1);
  db.prepare("INSERT INTO RuntimeExecutionProvenance VALUES(?,?,?,?,?)").run(b.runId,b.userId,b.projectId,"dispatch-provenance-v1","pristine");
  db.exec("COMMIT");
  db.prepare("INSERT INTO Project VALUES(?,?)").run(b.projectId,b.userId);
  db.prepare("INSERT INTO AnalysisPlan VALUES(?,?,?,?,?,?,?,?,?,?)").run("plan1",b.userId,b.projectId,"locked","a1",inputPlan.paramsJson,1,256,10,1);
  files.forEach(f=>db.prepare("INSERT INTO ProjectFile VALUES(?,?,?,?,?,?,?)").run(f.id,b.projectId,f.name,f.kind,f.relPath,f.size,f.sha256));
  const evidence={revision:1,inputHash,approvedByUserId:b.userId,stagedInputs:{schema:1,runId:b.runId,revision:1,inputHash,ownerId:b.userId,projectId:b.projectId,
    inputs:[...files].reverse().map(f=>({fileId:f.id,name:f.name,sha256:f.sha256,sizeBytes:Number(f.size),isolation:"contract_only"}))}};
  db.prepare("INSERT INTO AgentRunEvent VALUES(?,?,?,?)").run(b.runId,1,"approval_evidence",JSON.stringify(evidence));
  const policy={enabled:true,model:"test-model",rateVersion:"v1",rateSource:"synthetic-test",inputMicrofenPerMillion:1,outputMicrofenPerMillion:1,
    promptValidatorId:"validator1",contextSource:"synthetic-test",validUntil:"2099-01-01T00:00:00.000Z",maxCostMicrofen:2,maxRequests:1,maxPromptTokens:1,maxCompletionTokens:1};
  const policyJson=JSON.stringify({schemaVersion:1,payer:"platform",...binding,configNamespace:"model-routing",configKey:"a1-platform-model-policy",configVersion:1,configHash:sha,policy});
  db.prepare("INSERT INTO AgentModelApproval VALUES(?,?,?,?,?,?,?,?,?,?)").run(b.runId,b.revisionId,1,b.userId,b.projectId,inputHash,1,sha,policyJson,hash(policyJson));
  const executionPolicy={fixtureOnly:true,network:"none"};
  const snapshot:ApprovedExecutionSnapshot={schema:1,...binding,planDigest:approvedRecordDigest(plan),budgetDigest:approvedRecordDigest(budget),modelPolicyDigest:hash(policyJson),
    imageDigest:`sha256:${sha}`,executionPolicyJson:JSON.stringify(executionPolicy),executionPolicyDigest:approvedRecordDigest(executionPolicy)};
  db.prepare("INSERT INTO FixtureExecutionSnapshot VALUES(?,?)").run(b.runId,JSON.stringify(snapshot));
  const tx:GrantSql={execute:async(sql,...values)=>Number(db.prepare(sql).run(...values).changes),query:async<T>(sql:string,...values:(string|number|null)[])=>db.prepare(sql).all(...values) as T[]};
  const database:GrantDatabase={transaction:async fn=>{db.exec("BEGIN IMMEDIATE");try {const v=await fn(tx);db.exec("COMMIT");return v;} catch(e){db.exec("ROLLBACK");throw e;}}};
  const resolver=createApprovedContentResolver({...helpers,readSnapshot:async(t,a)=>{
    assert.equal(t,tx); const [row]=await t.query<{json:string}>("SELECT json FROM FixtureExecutionSnapshot WHERE runId=?",a.runId);
    return row ? JSON.parse(row.json) as ApprovedExecutionSnapshot : null;
  }});
  const store=new ExecutionGrantStore(database,resolver,()=>1000);
  return {db,store,plan,budget,snapshot,evidence,policyJson,close:()=>{db.close();rmSync(dir,{recursive:true});}};
}

test("real baseline hash/model helpers resolve owned SQLite evidence in approval order",async()=>{
  const f=fixture();try {
    const grant=await f.store.issueForDispatch(b,"dispatch"),content=JSON.parse(grant.manifestJson);
    assert.deepEqual(content.inputs.map((x:{fileId:string})=>x.fileId),["file2","file1"]);
    assert.deepEqual(content.outputs,["result.tsv"]);
    assert.equal(content.planDigest,approvedRecordDigest(f.plan));
    assert.equal(content.budgetDigest,approvedRecordDigest(f.budget));
    assert.equal(content.modelPolicyDigest,hash(f.policyJson));
    assert.equal((await f.store.issueForDispatch(b,"dispatch")).approvedContentDigest,grant.approvedContentDigest);
  }finally{f.close();}
});

test("missing frozen execution snapshot fails closed despite valid approval rows",async()=>{
  const f=fixture();try {f.db.exec("DELETE FROM FixtureExecutionSnapshot");await assert.rejects(f.store.issueForDispatch(b,"dispatch"),/execution_snapshot_missing/);
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM AgentExecutionGrant").get()!.n,0);
  }finally{f.close();}
});

test("sealed sampleCount must match input hash even when frozen snapshot matches sealed plan",async()=>{
  const f=fixture();try {
    f.plan.sampleCount=2;
    f.db.prepare("UPDATE AgentPlanRevision SET planJson=?").run(JSON.stringify(f.plan));
    // Snapshot agrees with the changed sealed plan; all approval/evidence/model
    // input hashes still describe the current locked plan's sampleCount=1.
    f.db.prepare("UPDATE FixtureExecutionSnapshot SET json=?").run(JSON.stringify({...f.snapshot,planDigest:approvedRecordDigest(f.plan)}));
    await assert.rejects(f.store.issueForDispatch(b,"dispatch"),/approved_content_plan_changed/);
    assert.equal(f.db.prepare("SELECT count(*) AS n FROM AgentExecutionGrant").get()!.n,0);
  }finally{f.close();}
});

test("owner, live file identity, plan, input evidence and ambiguity reject",async()=>{
  const mutations=[
    "UPDATE Project SET userId='other'", "UPDATE AgentRun SET planId='other'", "UPDATE AgentRun SET inputHash='other'", "UPDATE ProjectFile SET size=6 WHERE id='file1'",
    "UPDATE ProjectFile SET sha256='"+"b".repeat(64)+"' WHERE id='file1'", "UPDATE AnalysisPlan SET cpus=2",
    "DELETE FROM AgentRunEvent", "INSERT INTO AgentRunEvent SELECT runId,seq+1,type,payloadJson FROM AgentRunEvent",
  ];
  for(const sql of mutations){const f=fixture();try{f.db.exec(sql);await assert.rejects(f.store.issueForDispatch(b,"dispatch"),/approved_content_/);}finally{f.close();}}
  for(const key of ["ownerId","inputHash","projectId"]){const f=fixture();try{
    const changed={...f.evidence,stagedInputs:{...f.evidence.stagedInputs,[key]:"wrong"}};
    f.db.prepare("UPDATE AgentRunEvent SET payloadJson=?").run(JSON.stringify(changed));
    await assert.rejects(f.store.issueForDispatch(b,"dispatch"),/evidence_binding_invalid/);
  }finally{f.close();}}
});

test("model identity/hash/semantic expiry and execution snapshot bindings reject",async()=>{
  for(const sql of ["UPDATE AgentModelApproval SET userId='other'","UPDATE AgentModelApproval SET policyHash='bad'","UPDATE AgentModelApproval SET configVersion=2"]){
    const f=fixture();try{f.db.exec(sql);await assert.rejects(f.store.issueForDispatch(b,"dispatch"),/approved_content_/);}finally{f.close();}}
  const f=fixture();try {
    const row=JSON.parse(f.policyJson);row.policy.validUntil="2000-01-01T00:00:00.000Z";const changed=JSON.stringify(row);
    f.db.prepare("UPDATE AgentModelApproval SET policyJson=?,policyHash=?").run(changed,hash(changed));
    await assert.rejects(f.store.issueForDispatch(b,"dispatch"),/a1_model_policy_invalid/);
  }finally{f.close();}
  for(const key of ["userId","planDigest","budgetDigest","modelPolicyDigest","imageDigest","executionPolicyDigest"]){const f=fixture();try{
    f.db.prepare("UPDATE FixtureExecutionSnapshot SET json=?").run(JSON.stringify({...f.snapshot,[key]:"wrong"}));
    await assert.rejects(f.store.issueForDispatch(b,"dispatch"),/approved_content_/);
  }finally{f.close();}}
});

test("output whitelist, device names and aliases fail closed even with internally matching approval",async()=>{
  for(const outputs of [["bad.exe"],["CON.txt"],["x.tsv","X.tsv"],Array.from({length:17},(_,i)=>`x${i}.tsv`),["a".repeat(177)+".txt"],["a".repeat(176)+".txt"]]){
    const f=fixture();try {
      f.plan.params.outputFiles=outputs;
      const paramsJson=JSON.stringify(f.plan.params),files=["file1","file2"].map(id=>({id,name:`${id}.txt`,kind:"text",relPath:`uploads/${id}`,size:BigInt(5),sha256:sha}));
      const inputHash=helpers.hashPlanInputRecords({id:"plan1",projectId:b.projectId,pipelineId:"a1",paramsJson,cpus:1,memMb:256,timeSec:10,sampleCount:1},files);
      f.db.prepare("UPDATE AnalysisPlan SET paramsJson=?").run(paramsJson);
      f.db.prepare("UPDATE AgentRun SET inputHash=?").run(inputHash);
      f.db.prepare("UPDATE AgentPlanRevision SET planJson=?,inputHash=?").run(JSON.stringify(f.plan),inputHash);
      f.evidence.inputHash=inputHash;f.evidence.stagedInputs.inputHash=inputHash;
      f.db.prepare("UPDATE AgentRunEvent SET payloadJson=?").run(JSON.stringify(f.evidence));
      const model=JSON.parse(f.policyJson);model.inputHash=inputHash;const modelJson=JSON.stringify(model);
      f.db.prepare("UPDATE AgentModelApproval SET inputHash=?,policyJson=?,policyHash=?").run(inputHash,modelJson,hash(modelJson));
      f.db.prepare("UPDATE FixtureExecutionSnapshot SET json=?").run(JSON.stringify({...f.snapshot,inputHash,planDigest:approvedRecordDigest(f.plan),modelPolicyDigest:hash(modelJson)}));
      if (outputs[0].length===180 && outputs.length===1) {
        assert.deepEqual(JSON.parse((await f.store.issueForDispatch(b,"dispatch")).manifestJson).outputs,outputs);
      } else {
        await assert.rejects(f.store.issueForDispatch(b,"dispatch"),/outputs_invalid/);
      }
    }finally{f.close();}
  }
});
