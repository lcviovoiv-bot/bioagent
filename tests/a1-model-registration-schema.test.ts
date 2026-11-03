import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GrantSql } from "../src/lib/agent/runtime/a1-execution-grant-store";
import { MODEL_REGISTRATION_DDL, MODEL_REGISTRATION_TRIGGERS, assertModelRegistrationSchema, expectedModelRegistration, readBoundModelRegistration } from "../src/lib/agent/runtime/a1-model-registration-store";
import { MODEL_REGISTER_FIELDS, registerGuardianModel, type ModelRegistrationCommand } from "../src/lib/agent/runtime/a1-model-register";
import { readGuardianModelBootstrap } from "../src/lib/agent/runtime/a1-model-bootstrap";
import { GUARDIAN_BOOTSTRAP_DDL, GUARDIAN_BOOTSTRAP_TRIGGERS } from "../src/lib/agent/runtime/a1-guardian-bootstrap";
import { EFFECT_ADMISSION_DDL, EFFECT_ADMISSION_TRIGGERS } from "../src/lib/agent/runtime/a1-effect-admission";
import { CLOSING_SEAL_DDL, CLOSING_SEAL_TRIGGERS } from "../src/lib/agent/runtime/a1-closing-seal-schema";
import { GUARDIAN_MODEL_LEDGER_SCHEMA } from "../src/lib/agent/runtime/a1-guardian-model-registration";
import { freezeA1ModelPolicy } from "../src/lib/agent/runtime/a1-model-policy";
import { approvedContentJson, approvedContentDigest } from "../src/lib/agent/runtime/a1-approved-content";
import { installPrestartFenceFixture } from "./fixtures/prestart-fence-setup";

const sha = "a".repeat(64);
const projection = { binding: {runId:"r",revisionId:"v",dispatchId:"d",modelPolicyHash:sha,approvedContentDigest:sha},bindingDigest:sha,
  deploymentPin:{deploymentId:"dep",configVersion:1,configHash:sha,ledgerInstanceId:sha,contextRegistryDigest:sha,providerProfileDigest:sha} };
function adapter(db: DatabaseSync): GrantSql {
  return { query: async<T>(sql:string,...args:(string|number|null)[]) => db.prepare(sql).all(...args) as T[], execute:async(sql,...args)=>Number(db.prepare(sql).run(...args).changes) };
}
function install(db:DatabaseSync) { db.exec([MODEL_REGISTRATION_DDL,...MODEL_REGISTRATION_TRIGGERS].join(";")); }
function insert(db:DatabaseSync, schema:string, policy=projection) {
  db.prepare(`INSERT INTO ${schema}.A1ModelRegistration VALUES(${Array(15).fill("?").join(",")})`).run(...Object.values(expectedModelRegistration(policy)),Date.now());
}

test("main empty with an exact TEMP registration and fake matching row fails closed",async()=>{
  const db=new DatabaseSync(":memory:");try {
    install(db);
    db.exec(MODEL_REGISTRATION_DDL.replace("CREATE TABLE", "CREATE TEMP TABLE"));
    insert(db,"temp");
    assert.equal(db.prepare("SELECT count(*) AS n FROM main.A1ModelRegistration").get()!.n,0);
    await assert.rejects(readBoundModelRegistration(adapter(db),projection),/model_registration_schema_not_ready/);
  }finally{db.close();}
});

test("TEMP-only canonical table and triggers never satisfy main schema",async()=>{
  const db=new DatabaseSync(":memory:");try {
    db.exec([MODEL_REGISTRATION_DDL.replace("CREATE TABLE","CREATE TEMP TABLE"),...MODEL_REGISTRATION_TRIGGERS.map(s=>s.replace("CREATE TRIGGER","CREATE TEMP TRIGGER"))].join(";"));
    insert(db,"temp");
    await assert.rejects(readBoundModelRegistration(adapter(db),projection),/model_registration_schema_not_ready/);
  }finally{db.close();}
});

for(const [label,sql] of [
  ["case variant table", "CREATE TEMP TABLE a1mOdElReGiStRaTiOn(x)"],
  ["case variant view", "CREATE TEMP VIEW A1MODELREGISTRATION AS SELECT 1 AS x"],
  ["trigger targeting main", "CREATE TEMP TRIGGER innocent AFTER INSERT ON main.a1modelregistration BEGIN SELECT 1; END"],
  ["trigger reserved name", "CREATE TEMP TABLE other(x); CREATE TEMP TRIGGER a1modelregistration_NO_UPDATE AFTER INSERT ON other BEGIN SELECT 1; END"],
  ["index reserved name", "CREATE TEMP TABLE other(x); CREATE INDEX temp.A1MODELREGISTRATION_no_delete ON other(x)"],
  ["index table name", "CREATE TEMP TABLE other(x); CREATE INDEX temp.A1MODELREGISTRATION ON other(x)"],
  ["index targeting case variant table", "CREATE TEMP TABLE a1modelregistration(x); CREATE INDEX temp.innocent ON a1modelregistration(x)"],
] as const) test(`rejects TEMP ${label}`,async()=>{
  const db=new DatabaseSync(":memory:");try { install(db);db.exec(sql);await assert.rejects(assertModelRegistrationSchema(adapter(db)),/model_registration_schema_not_ready/); }finally{db.close();}
});

test("preserves exact main DDL and all immutable triggers",async()=>{
  for(const sql of ["DROP TRIGGER A1ModelRegistration_no_update", "DROP TRIGGER A1ModelRegistration_no_delete", "DROP TRIGGER A1ModelRegistration_no_replace", "DROP TABLE A1ModelRegistration; CREATE TABLE A1ModelRegistration(dispatchId)"]) {
    const db=new DatabaseSync(":memory:");try {install(db);db.exec(sql);await assert.rejects(assertModelRegistrationSchema(adapter(db)),/model_registration_schema_not_ready/);}finally{db.close();}
  }
  const db=new DatabaseSync(":memory:");try {
    install(db);db.exec("CREATE TEMP TABLE unrelated(x)");insert(db,"main");
    assert.ok(await readBoundModelRegistration(adapter(db),projection));
    for(const sql of ["UPDATE main.A1ModelRegistration SET runId='x'", "DELETE FROM main.A1ModelRegistration", "INSERT OR REPLACE INTO main.A1ModelRegistration SELECT * FROM main.A1ModelRegistration"])
      assert.throws(()=>db.exec(sql),/model_registration_immutable/);
    await assert.rejects(readBoundModelRegistration(adapter(db),{...projection,bindingDigest:"b".repeat(64)}),/model_registration_conflict/);
  }finally{db.close();}
});

async function registrationFixture(db:DatabaseSync) {
  install(db);installPrestartFenceFixture(db);
  db.exec([GUARDIAN_BOOTSTRAP_DDL,...GUARDIAN_BOOTSTRAP_TRIGGERS,EFFECT_ADMISSION_DDL,...EFFECT_ADMISSION_TRIGGERS,CLOSING_SEAL_DDL,...CLOSING_SEAL_TRIGGERS].join(";"));
  db.exec("CREATE TABLE AgentRun(id TEXT,workerLeaseUntil INTEGER); CREATE TABLE PlatformConfig(namespace TEXT,key TEXT,version INTEGER,valueJson TEXT); CREATE TABLE AgentModelApproval(runId TEXT,revisionId TEXT,revision INTEGER,userId TEXT,projectId TEXT,inputHash TEXT,configVersion INTEGER,configHash TEXT,policyJson TEXT,policyHash TEXT)");
  const now=Date.now(),context={dispatchId:"d",executionId:"e",instance:"i",startNonce:"n",epoch:1,guardianGeneration:sha,storageGeneration:sha,requestDigest:sha,now,leaseUntil:now+20000};
  const binding={runId:"r",revisionId:"v",revision:1,userId:"u",projectId:"p",inputHash:sha};
  const policy={enabled:true,model:"deepseek-chat",rateVersion:"v1",rateSource:"operator-approved",inputMicrofenPerMillion:10,outputMicrofenPerMillion:20,promptValidatorId:"context-v1",contextSource:"operator-approved",validUntil:"2099-01-01T00:00:00.000Z",maxCostMicrofen:100,maxRequests:2,maxPromptTokens:1000,maxCompletionTokens:100};
  let model:any;
  await freezeA1ModelPolicy({platformConfig:{findUnique:async()=>({version:1,valueJson:JSON.stringify(policy)})},agentModelApproval:{create:async({data}:any)=>{model=data;}}} as never,binding);
  db.prepare("INSERT INTO AgentModelApproval VALUES(?,?,?,?,?,?,?,?,?,?)").run(...Object.values(model) as any[]);
  const manifest={schema:1,...binding,planDigest:sha,budgetDigest:sha,modelPolicyDigest:model.policyHash,executionPolicyDigest:sha,imageDigest:`sha256:${sha}`,inputs:[],outputs:[]};
  db.prepare("INSERT INTO AgentExecutionGrant(runId,revisionId,userId,projectId,approvedContentDigest,manifestJson,dispatchId,nodeLeaseHash,state) VALUES('r','v','u','p',?,?,'d',?,'issued')").run(approvedContentDigest(manifest),approvedContentJson(manifest),sha);
  db.prepare("INSERT INTO RuntimeExecutionOutcomeDispatchBinding VALUES('r','v','d',1,'u','p',?,?,'dep','signer','kid',?,'e','i','n',1)").run(approvedContentDigest(manifest),sha,sha);
  db.prepare("INSERT INTO AgentRun VALUES('r',?)").run(context.leaseUntil);
  db.prepare("INSERT INTO A1GuardianBootstrap VALUES('d',?,?,'e','i','n',1,?,?)").run(sha,sha,sha,now);
  db.prepare("INSERT INTO PlatformConfig VALUES('a1-guardian-model','dep',1,?)").run(JSON.stringify({schema:1,status:"active",ledgerSchemaId:GUARDIAN_MODEL_LEDGER_SCHEMA,ledgerInstanceId:sha,contextRegistryDigest:sha,providerProfileDigest:sha}));
  const tx=adapter(db),projection=await readGuardianModelBootstrap(tx,context,"dep"),expected=expectedModelRegistration(projection);
  const command=Object.fromEntries(MODEL_REGISTER_FIELDS.map(k=>[k,expected[k]])) as ModelRegistrationCommand;
  return {tx,context,command,projection};
}

test("real register persists main across connections, reconciles, and closing blocks reuse",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"registration-schema-")),path=join(dir,"owned.sqlite"),db=new DatabaseSync(path);
  try {
    const f=await registrationFixture(db);
    assert.equal((await registerGuardianModel(f.tx,f.context,"dep",f.command)).action,"registered");
    const other=new DatabaseSync(path);try{assert.ok(await readBoundModelRegistration(adapter(other),f.projection));}finally{other.close();}
    assert.equal((await registerGuardianModel(f.tx,f.context,"dep",f.command)).action,"reconcile");
    db.prepare("INSERT INTO A1ClosingSeal VALUES('r','seal','{}','authority_lost','{}',?,?,'a1-run-closing-seal-v1')").run(sha,Date.now());
    await assert.rejects(registerGuardianModel(f.tx,f.context,"dep",f.command),/a1_run_closing/);
    assert.equal(db.prepare("SELECT count(*) AS n FROM main.A1ModelRegistration").get()!.n,1);
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test("real register refuses a TEMP shadow before writing main",async()=>{
  const db=new DatabaseSync(":memory:");try {
    const f=await registrationFixture(db);db.exec(MODEL_REGISTRATION_DDL.replace("CREATE TABLE","CREATE TEMP TABLE"));
    await assert.rejects(registerGuardianModel(f.tx,f.context,"dep",f.command),/model_registration_schema_not_ready/);
    assert.equal(db.prepare("SELECT count(*) AS n FROM main.A1ModelRegistration").get()!.n,0);
    assert.equal(db.prepare("SELECT count(*) AS n FROM temp.A1ModelRegistration").get()!.n,0);
  }finally{db.close();}
});
