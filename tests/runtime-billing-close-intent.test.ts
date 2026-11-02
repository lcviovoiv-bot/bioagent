import { OUTCOME_DISPATCH_DDL } from "../src/lib/agent/runtime/runtime-execution-outcome-store";
import { CLOSING_SEAL_DDL,CLOSING_SEAL_TRIGGERS } from "../src/lib/agent/runtime/a1-closing-seal-schema";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { EXECUTION_GRANT_SQLITE_DDL } from "../src/lib/agent/runtime/a1-execution-grant-schema";
import { CLOSE_EVIDENCE_DDL,CLOSE_INTENT_DDL,CLOSE_INDEX_DDLS,prepareRuntimeClose,markCloseUnknown,completeRuntimeClose,assertNoRuntimeCloseIntent,runtimeRevisionSetDigest } from "../src/lib/agent/runtime/runtime-billing-close-intent";
import type {GrantSql} from "../src/lib/agent/runtime/a1-execution-grant-store";
const {DatabaseSync}=createRequire(import.meta.url)("node:sqlite") as {DatabaseSync:new(path:string)=>any};
function fixture(){
 const db=new DatabaseSync(":memory:"); db.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,planId TEXT,status TEXT,billingJobId TEXT);
 CREATE TABLE Job(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,planId TEXT,adapter TEXT,externalId TEXT,workflowMetaJson TEXT);
 CREATE TABLE TaskBill(id TEXT PRIMARY KEY,jobId TEXT,userId TEXT,status TEXT,billingAuthority TEXT,controlBillId TEXT,frozenFen INTEGER);
 CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,revision INTEGER,status TEXT);
 INSERT INTO AgentRun VALUES('r','u','p','plan','completed','j'); INSERT INTO Job VALUES('j','u','p','plan','agent-runtime','agent-runtime:r','{}');
 INSERT INTO TaskBill VALUES('b','j','u','running','local','',100); INSERT INTO AgentPlanRevision VALUES('rev1','r',1,'approved'),('rev2','r',2,'approved');`);
 db.exec(EXECUTION_GRANT_SQLITE_DDL); db.exec(CLOSING_SEAL_DDL); for(const sql of CLOSING_SEAL_TRIGGERS) db.exec(sql);db.exec(CLOSE_EVIDENCE_DDL);db.exec(CLOSE_INTENT_DDL);for(const ddl of CLOSE_INDEX_DDLS) db.exec(ddl);
 db.exec(OUTCOME_DISPATCH_DDL); db.exec(readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"),"utf8"));
 db.exec(readFileSync(resolve("prisma/sql/20261102_runtime_prestart_failure_fence.sql"),"utf8"));
 const tx:GrantSql={execute:async(sql,...v)=>Number(db.prepare(sql).run(...v).changes),query:async<T>(sql:string,...v:(string|number|null)[])=>db.prepare(sql).all(...v) as T[]};
 async function transact<T>(fn:(tx:GrantSql)=>Promise<T>){db.exec('BEGIN IMMEDIATE');try{const v=await fn(tx);db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}}
 // Synthetic evidence illustrates the contract; it is not a real cleanup or funding attestation.
 async function evidence(){const digest=await runtimeRevisionSetDigest(tx,'r');db.prepare(`INSERT INTO RuntimeBillingCloseEvidence VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run('r','j','b','dispatch-grant-v1','completed','settle',40,'test',digest,'a'.repeat(64),'local','','b'.repeat(64),'c'.repeat(64));}
 return {db,tx,transact,evidence};
}
test("immutable intent, transition monotonicity and fence survive retries",async()=>{
 const f=fixture();try{await f.evidence();const intent=await f.transact(tx=>prepareRuntimeClose(tx,'r'));assert.equal(intent.actualFen,40);assert.equal(intent.state,'prepared');
 assert.deepEqual(await f.transact(tx=>prepareRuntimeClose(tx,'r')),intent);
 await assert.rejects(f.transact(tx=>assertNoRuntimeCloseIntent(tx,{runId:'r'})),/runtime_close_fenced/);
 await assert.rejects(f.transact(tx=>completeRuntimeClose(tx,{...intent,actualFen:41})),/close_payload_mismatch/);
 f.db.exec("UPDATE RuntimeBillingCloseEvidence SET actualFen=41");await assert.rejects(f.transact(tx=>prepareRuntimeClose(tx,'r')),/close_payload_mismatch/);f.db.exec("UPDATE RuntimeBillingCloseEvidence SET actualFen=40");
 const unknown=await f.transact(tx=>markCloseUnknown(tx,intent));assert.equal(unknown.state,'external_unknown');assert.equal((await f.transact(tx=>markCloseUnknown(tx,intent))).state,'external_unknown');
 const done=await f.transact(tx=>completeRuntimeClose(tx,intent));assert.equal(done.state,'completed');assert.equal((await f.transact(tx=>completeRuntimeClose(tx,intent))).state,'completed');
 await assert.rejects(f.transact(tx=>markCloseUnknown(tx,intent)),/close_state_regression/);f.db.exec("UPDATE TaskBill SET status='settled'");assert.equal((await f.transact(tx=>prepareRuntimeClose(tx,'r'))).state,'completed');
 }finally{f.db.close();}
});
test("historical active grants, absent schema or evidence, legacy closed bill and unresolved funding reject",async()=>{
 for(const cause of ['active','unknown','schema','evidence','closed','funding','revision'] as const){const f=fixture();try{await f.evidence();
  if(cause==='active'||cause==='unknown') f.db.prepare("INSERT INTO AgentExecutionGrant VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run('r','old','u','p','d','m','dispatch','hash',cause==='active'?'claimed':'unknown','e','i','n',1,1000,0,null);
  if(cause==='schema') f.db.exec('DROP TABLE AgentExecutionGrant');
  if(cause==='evidence') f.db.exec('DELETE FROM RuntimeBillingCloseEvidence');
  if(cause==='closed') f.db.exec("UPDATE TaskBill SET status='forfeit'");
  if(cause==='funding') f.db.exec("UPDATE AgentRun SET status='funding_unknown'");
  if(cause==='revision') f.db.exec("INSERT INTO AgentPlanRevision VALUES('rev3','r',3,'approved')");
  await assert.rejects(f.transact(tx=>prepareRuntimeClose(tx,'r')));
  assert.equal(f.db.prepare('SELECT count(*) AS n FROM RuntimeBillingCloseIntent').get().n,0);
 }finally{f.db.close();}}
});

import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
test("schema artifacts match and Prisma no-op push preserves intent constraints and row",()=>{
 const dir=mkdtempSync(join(tmpdir(),"close-push-")),path=join(dir,"db.sqlite"),schema=join(dir,"schema.prisma"); const db=new DatabaseSync(path);
 try {
  const sql=readFileSync(resolve("prisma/sql/20261102_runtime_billing_close_intent.sql"),"utf8").replaceAll("\r\n","\n");
  assert.equal(sql.trim(),`${CLOSE_EVIDENCE_DDL};\n${CLOSE_INTENT_DDL};\n${CLOSE_INDEX_DDLS.map(x=>x+";").join("\n")}`);db.exec(sql);
  db.prepare("INSERT INTO RuntimeBillingCloseIntent VALUES (?,?,?,?,?,?,?,?,?,?,?)").run('r','j','b','local','','settle',40,'test','a'.repeat(64),'b'.repeat(64),'prepared');
  const before=db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all();
  const full=readFileSync(resolve("prisma/schema.prisma"),"utf8");const models=('model RuntimeBillingCloseEvidence {'+full.split('model RuntimeBillingCloseEvidence {')[1]).split('model RuntimeExecutionProvenance {')[0];
  writeFileSync(schema,`datasource db {\n provider = "sqlite"\n url = env("DATABASE_URL")\n}\n${models}`);
  const result=spawnSync(process.execPath,[resolve("node_modules/prisma/build/index.js"),"db","push","--skip-generate","--schema",schema],{env:{...process.env,DATABASE_URL:`file:${path.replaceAll("\\","/")}`},encoding:"utf8",timeout:60000});
  assert.equal(result.status,0,result.stderr);assert.deepEqual(db.prepare("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").all(),before);assert.equal(db.prepare("SELECT count(*) AS n FROM RuntimeBillingCloseIntent").get().n,1);
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
test("missing intent schema and database failure do not produce success",async()=>{
 const f=fixture();try {await f.evidence();f.db.exec('DROP TABLE RuntimeBillingCloseIntent');await assert.rejects(f.transact(tx=>prepareRuntimeClose(tx,'r')),/close_schema_not_ready/);await assert.rejects(f.transact(tx=>assertNoRuntimeCloseIntent(tx,{runId:'r'})),/close_schema_not_ready/);}finally{f.db.close();}
});

test("missing unique index fails readiness",async()=>{const f=fixture();try{await f.evidence();f.db.exec("DROP INDEX RuntimeBillingCloseIntent_jobId_key");await assert.rejects(f.transact(tx=>prepareRuntimeClose(tx,'r')),/close_schema_not_ready/);assert.equal(f.db.prepare('SELECT count(*) AS n FROM RuntimeBillingCloseIntent').get().n,0);}finally{f.db.close();}});
test("real Prisma SQLite returns safe numeric amounts across intent transitions and JSON",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"close-prisma-")),path=join(dir,"owned.sqlite");
 const raw=new DatabaseSync(path);
 raw.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,planId TEXT,status TEXT,billingJobId TEXT);
 CREATE TABLE Job(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,planId TEXT,adapter TEXT,externalId TEXT,workflowMetaJson TEXT);
 CREATE TABLE TaskBill(id TEXT PRIMARY KEY,jobId TEXT,userId TEXT,status TEXT,billingAuthority TEXT,controlBillId TEXT,frozenFen INTEGER);
 CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,revision INTEGER,status TEXT);
 INSERT INTO AgentRun VALUES('r','u','p','plan','completed','j'); INSERT INTO Job VALUES('j','u','p','plan','agent-runtime','agent-runtime:r','{}');
 INSERT INTO TaskBill VALUES('b','j','u','running','local','',100); INSERT INTO AgentPlanRevision VALUES('rev1','r',1,'approved');`);
 raw.exec(EXECUTION_GRANT_SQLITE_DDL); raw.exec(CLOSING_SEAL_DDL); for(const sql of CLOSING_SEAL_TRIGGERS) raw.exec(sql);raw.exec(CLOSE_EVIDENCE_DDL);raw.exec(CLOSE_INTENT_DDL);for(const ddl of CLOSE_INDEX_DDLS)raw.exec(ddl);
 raw.exec(OUTCOME_DISPATCH_DDL); raw.exec(readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"),"utf8"));
 raw.exec(readFileSync(resolve("prisma/sql/20261102_runtime_prestart_failure_fence.sql"),"utf8")); raw.close();
 const { PrismaClient }=await import("@prisma/client");
 const { prismaGrantDatabase }=await import("../src/lib/agent/runtime/a1-execution-grant-store");
 const client=new PrismaClient({datasources:{db:{url:`file:${path.replaceAll("\\","/")}`}}});const adapter=prismaGrantDatabase(client);
 try {
  await adapter.transaction(async tx=>{const rev=await runtimeRevisionSetDigest(tx,'r');
   // Synthetic evidence exercises persistence only; it proves no actual cleanup.
   await tx.execute("INSERT INTO RuntimeBillingCloseEvidence VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",'r','j','b','dispatch-grant-v1','completed','settle',40,'test',rev,'a'.repeat(64),'local','','b'.repeat(64),'c'.repeat(64));});
  const first=await adapter.transaction(tx=>prepareRuntimeClose(tx,'r'));
  const replay=await adapter.transaction(tx=>prepareRuntimeClose(tx,'r'));
  const unknown=await adapter.transaction(tx=>markCloseUnknown(tx,first));
  const done=await adapter.transaction(tx=>completeRuntimeClose(tx,unknown));
  for(const result of [first,replay,unknown,done]) {assert.equal(typeof result.actualFen,'number');assert.equal(result.actualFen,40);assert.equal(JSON.parse(JSON.stringify(result)).actualFen,40);}
 } finally {await client.$disconnect();rmSync(dir,{recursive:true,force:true});}
});
