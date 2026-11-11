import { OUTCOME_DISPATCH_DDL } from "../src/lib/agent/runtime/runtime-execution-outcome-store";
import { CLOSING_SEAL_DDL,CLOSING_SEAL_TRIGGERS } from "../src/lib/agent/runtime/a1-closing-seal-schema";
import { PROVENANCE_DDL, PROVENANCE_TRIGGERS } from "../src/lib/agent/runtime/runtime-execution-provenance";
import { CLOSE_EVIDENCE_DDL, CLOSE_INTENT_DDL, CLOSE_INDEX_DDLS, prepareRuntimeClose, completeRuntimeClose, runtimeRevisionSetDigest } from "../src/lib/agent/runtime/runtime-billing-close-intent";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { ExecutionGrantStore, EXECUTION_GRANT_SQLITE_DDL, prismaGrantDatabase, type GrantDatabase, type GrantSql, type Holder } from "../src/lib/agent/runtime/a1-execution-grant-store";
import { approvedContentDigest, approvedContentJson, type ApprovedContent } from "../src/lib/agent/runtime/a1-approved-content";

// Node 24 runtime provides SQLite; the repository's older @types/node does not.
// Describe only the synchronous API used by these owned integration fixtures.
type SqlValue = string | number | bigint | null | Uint8Array;
interface SqliteDatabase {
  exec(sql: string): void;
  close(): void;
  prepare(sql: string): {
    run(...values: SqlValue[]): { changes: number | bigint };
    all(...values: SqlValue[]): Record<string, SqlValue>[];
    get(...values: SqlValue[]): Record<string, SqlValue> | undefined;
  };
}
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
  DatabaseSync: new (path: string) => SqliteDatabase;
};

const b = { runId:"run1", revisionId:"rev1", userId:"user1", projectId:"project1" };
const h: Holder = { executionId:"exec1", instance:"instance1", startNonce:"nonce1", epoch:1 };
const sha = "a".repeat(64);
const manifest: ApprovedContent = { schema:1,...b,revision:1,inputHash:sha,planDigest:sha,budgetDigest:sha,
  modelPolicyDigest:sha,executionPolicyDigest:sha,imageDigest:`sha256:${sha}`,inputs:[{fileId:"file1",sizeBytes:5,sha256:sha}],outputs:["result"] };

// Two independent real SQLite connections. BEGIN IMMEDIATE contention is retried
// only before entering the transaction; no uncertain commit/claim is retried.
function adapter(db: SqliteDatabase): GrantDatabase {
  const tx: GrantSql = {
    execute: async (sql,...values) => Number(db.prepare(sql).run(...values).changes),
    query: async <T>(sql: string,...values: (string | number | null)[]) => db.prepare(sql).all(...values) as T[],
  };
  return { transaction: async fn => {
    for (let i=0;;i++) {
      try { db.exec("BEGIN IMMEDIATE"); break; }
      catch (e) {
        if (i >= 100 || !String(e).includes("database is locked")) throw e;
        await new Promise(resolve => setTimeout(resolve,1));
      }
    }
    try { const result = await fn(tx); db.exec("COMMIT"); return result; }
    catch(e) { db.exec("ROLLBACK"); throw e; }
  } };
}
function fixture() {
  const dir = mkdtempSync(join(tmpdir(),"bioagent-grant-test-"));
  const first = new DatabaseSync(join(dir,"grant.sqlite"));
  first.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,approvedPlanRevisionId TEXT,
    cancelRequestedAt INTEGER,workerLeaseToken TEXT,workerLeaseUntil INTEGER,billingJobId TEXT,planId TEXT);
    CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,status TEXT,approvedByUserId TEXT,approvedAt INTEGER,
    planJson TEXT,budgetJson TEXT,inputHash TEXT,revision INTEGER);
    CREATE TABLE Job(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,planId TEXT,adapter TEXT,externalId TEXT,workflowMetaJson TEXT);
    CREATE TABLE TaskBill(id TEXT PRIMARY KEY,jobId TEXT,userId TEXT,status TEXT,billingAuthority TEXT,controlBillId TEXT,frozenFen INTEGER);
    INSERT INTO Job VALUES('job1','user1','project1','plan1','agent-runtime','agent-runtime:run1','{}');
    INSERT INTO TaskBill VALUES('bill1','job1','user1','running','local','',100);`);
  first.exec(EXECUTION_GRANT_SQLITE_DDL); first.exec(CLOSING_SEAL_DDL); for(const sql of CLOSING_SEAL_TRIGGERS) first.exec(sql); first.exec(CLOSE_EVIDENCE_DDL); first.exec(CLOSE_INTENT_DDL); for (const ddl of CLOSE_INDEX_DDLS) first.exec(ddl);
  first.exec(OUTCOME_DISPATCH_DDL);
  first.exec(readFileSync(join(process.cwd(),"prisma/sql/20261030_a1_registration_receipt.sql"),"utf8"));
  first.exec(readFileSync(join(process.cwd(),"prisma/sql/20261102_runtime_prestart_failure_fence.sql"),"utf8"));
  first.exec(PROVENANCE_DDL); for (const ddl of PROVENANCE_TRIGGERS) first.exec(ddl);
  // This fixture represents a newly created protocol run, not a legacy backfill.
  first.exec("BEGIN IMMEDIATE");
  first.prepare("INSERT INTO AgentRun VALUES(?,?,?,?,?,NULL,?,?,'job1','plan1')").run(b.runId,b.userId,b.projectId,"running",b.revisionId,"dispatch",900_000);
  first.prepare("INSERT INTO AgentPlanRevision VALUES(?,?,?,?,?,?,?,?,?)").run(b.revisionId,b.runId,"approved",b.userId,1,"{}","{}",sha,1);
  first.prepare("INSERT INTO RuntimeExecutionProvenance VALUES(?,?,?,?,?)").run(b.runId,b.userId,b.projectId,"dispatch-provenance-v1","pristine");
  first.exec("COMMIT");
  const second = new DatabaseSync(join(dir,"grant.sqlite"));
  let now = 1000, current = structuredClone(manifest);
  const resolver = async () => structuredClone(current);
  const a = new ExecutionGrantStore(adapter(first),resolver,()=>now);
  const c = new ExecutionGrantStore(adapter(second),resolver,()=>now);
  return { a,c,first,second,path:join(dir,"grant.sqlite"),setTime:(v:number)=>{now=v;},setManifest:(v:ApprovedContent)=>{current=v;},
    close:()=>{second.close(); first.close(); rmSync(dir,{recursive:true});} };
}

test("concurrent connections issue once and claim at most once; replay reconciles",async()=>{
  const f=fixture(); try {
    const [g,g2]=await Promise.all([f.a.issueForDispatch(b,"dispatch"),f.c.issueForDispatch(b,"dispatch")]);
    assert.equal(g.approvedContentDigest,g2.approvedContentDigest);
    assert.equal(f.first.prepare("SELECT count(*) AS n FROM AgentExecutionGrant").get()!.n,1);
    const attempts=await Promise.allSettled([f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500),f.c.claim(b,{...h,executionId:"exec2"},g.dispatchId,g.approvedContentDigest,500)]);
    assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1);
    const winner=attempts.find(x=>x.status==="fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof f.a.claim>>>;
    assert.equal(winner.value.action,"start");
    const holder=winner.value.grant as Holder;
    assert.equal((await f.a.claim(b,holder,g.dispatchId,g.approvedContentDigest,500)).action,"reconcile");
  } finally {f.close();}
});

test("invalid clocks roll back; unchanged duration rollback does not extend stored deadline; unknown cancel stays pending",async()=>{
  const f=fixture(); try {
    const g=await f.a.issueForDispatch(b,"dispatch");
    for(const bad of [NaN,Infinity,-1,1.5,Number.MAX_SAFE_INTEGER]) {
      f.setTime(bad);
      await assert.rejects(f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500),/invalid_clock/);
      assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"issued");
    }
    f.setTime(NaN); await assert.rejects(f.a.cancel(b),/invalid_clock/);
    assert.equal(f.first.prepare("SELECT cancelRequestedAt FROM AgentRun").get()!.cancelRequestedAt,null);
    f.setTime(1000); await f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500);
    f.setTime(500); assert.equal((await f.a.renew(b,h,g.dispatchId,500)).grant.leaseUntil,1500);
    f.setTime(1500); assert.equal((await f.a.renew(b,h,g.dispatchId,500)).grant.state,"unknown");
    assert.equal((await f.c.cancel(b)).pendingCleanup,true);
    assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"unknown");
  } finally {f.close();}
});

test("another revision's claimed or unknown execution blocks issue and first claim",async()=>{
  for (const state of ["claimed","unknown"] as const) {
    const f=fixture(); try {
      const g1=await f.a.issueForDispatch(b,"dispatch");
      await f.a.claim(b,h,g1.dispatchId,g1.approvedContentDigest,500);
      if (state === "unknown") {
        f.setTime(1500);
        assert.equal((await f.a.renew(b,h,g1.dispatchId,500)).grant.state,"unknown");
      }
      const b2={...b,revisionId:"rev2"};
      const m2={...manifest,revisionId:"rev2",revision:2};
      f.first.prepare("INSERT INTO AgentPlanRevision SELECT 'rev2',runId,status,approvedByUserId,approvedAt,planJson,budgetJson,inputHash,2 FROM AgentPlanRevision").run();
      f.first.exec("UPDATE AgentRun SET approvedPlanRevisionId='rev2'");
      f.setManifest(m2);
      await assert.rejects(f.c.issueForDispatch(b2,"dispatch"),/other_revision_active/);
      assert.equal(f.first.prepare("SELECT count(*) AS n FROM AgentExecutionGrant").get()!.n,1);
      // Independently exercise claim's guard against a previously issued row.
      f.first.prepare(`INSERT INTO AgentExecutionGrant
        (runId,revisionId,userId,projectId,approvedContentDigest,manifestJson,dispatchId,nodeLeaseHash,state)
        VALUES (?,?,?,?,?,?,'rev2dispatch',?,'issued')`).run(b2.runId,b2.revisionId,b2.userId,b2.projectId,approvedContentDigest(m2),approvedContentJson(m2),createHash("sha256").update("dispatch").digest("hex"));
      await assert.rejects(f.c.claim(b2,{...h,executionId:"exec2"},"rev2dispatch",approvedContentDigest(m2),500),/other_revision_active/);
      assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant WHERE revisionId='rev2'").get()!.state,"issued");
      assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant WHERE revisionId='rev1'").get()!.state,state);
      // Returning approval to the original holder still permits reconciliation.
      f.first.exec("UPDATE AgentRun SET approvedPlanRevisionId='rev1'"); f.setManifest(manifest);
      assert.equal((await f.a.claim(b,h,g1.dispatchId,g1.approvedContentDigest,500)).action,"reconcile");
    } finally {f.close();}
  }
});

test("stale revision cannot report successful cancellation; current cancel includes older holders",async()=>{
  const f=fixture(); try {
    const g=await f.a.issueForDispatch(b,"dispatch"); await f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500);
    f.first.prepare("INSERT INTO AgentPlanRevision SELECT 'rev2',runId,status,approvedByUserId,approvedAt,planJson,budgetJson,inputHash,2 FROM AgentPlanRevision").run();
    f.first.exec("UPDATE AgentRun SET approvedPlanRevisionId='rev2'");
    await assert.rejects(f.a.cancel(b),/cancel_revision_mismatch/);
    assert.equal(f.first.prepare("SELECT cancelRequestedAt FROM AgentRun").get()!.cancelRequestedAt,null);
    assert.equal((await f.a.cancel({...b,revisionId:"rev2"})).pendingCleanup,true);
    assert.equal(f.first.prepare("SELECT cancelPending FROM AgentExecutionGrant").get()!.cancelPending,1);
  } finally {f.close();}
});

test("Prisma adapter uses owned SQLite; cancellation milliseconds decode as DateTime",{skip:!process.env.BIOAGENT_PRISMA_CLIENT_PATH},async()=>{
  const f=fixture();
  const { PrismaClient } = createRequire(import.meta.url)(process.env.BIOAGENT_PRISMA_CLIENT_PATH!);
  const client = new PrismaClient({datasources:{db:{url:`file:${f.path.replaceAll("\\","/")}`}}});
  try {
    const store = new ExecutionGrantStore(prismaGrantDatabase(client),async()=>manifest,()=>1000);
    const g=await store.issueForDispatch(b,"dispatch");
    assert.equal((await store.claim(b,h,g.dispatchId,g.approvedContentDigest,500)).action,"start");
    assert.equal((await store.renew(b,h,g.dispatchId,500)).grant.leaseUntil,1500);
    assert.equal((await store.cancel(b)).pendingCleanup,true);
    const row=await client.agentRun.findUnique({where:{id:b.runId},select:{cancelRequestedAt:true}});
    assert.equal(row.cancelRequestedAt.getTime(),1000);
  } finally {await client.$disconnect(); f.close();}
});
test("cancel before claim blocks start; claim before cancel requires external cleanup",async()=>{
  for(const claimFirst of [false,true]) {
    const f=fixture(); try {
      const g=await f.a.issueForDispatch(b,"dispatch");
      if(claimFirst) await f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500);
      assert.equal((await f.c.cancel(b)).pendingCleanup,claimFirst);
      if(claimFirst) { assert.equal((await f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500)).action,"reconcile"); assert.equal((await f.a.renew(b,h,g.dispatchId,500)).action,"stop_required"); } else { await assert.rejects(f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500),/already_claimed/); await assert.rejects(f.a.renew(b,h,g.dispatchId,500),/renew_denied/); }
      const row=f.first.prepare("SELECT * FROM AgentExecutionGrant").get()!;
      assert.equal(row.state,claimFirst?"unknown":"terminal");
      if(claimFirst) assert.equal(row.cancelPending,1);
    } finally {f.close();}
  }
});
test("lost claim response and expired lease never grant a second start",async()=>{
  const f=fixture(); try {
    const g=await f.a.issueForDispatch(b,"dispatch");
    await f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500); // response discarded
    assert.equal((await f.c.claim(b,h,g.dispatchId,g.approvedContentDigest,500)).action,"reconcile");
    f.setTime(1500);
    const replay=await f.c.claim(b,h,g.dispatchId,g.approvedContentDigest,500);
    assert.equal(replay.action,"reconcile"); assert.equal(replay.grant.state,"unknown");
    await assert.rejects(f.a.claim(b,{...h,epoch:2},g.dispatchId,g.approvedContentDigest,500),/already_claimed/);
    assert.equal((await f.a.renew(b,h,g.dispatchId,500)).action,"stop_required");
  } finally {f.close();}
});
test("renew exact holder only, checks dispatch ownership and expires to unknown",async()=>{
  const f=fixture(); try {
    const g=await f.a.issueForDispatch(b,"dispatch"); await f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500);
    for(const key of ["executionId","instance","startNonce","epoch"] as const) {
      const wrong={...h,[key]:key==="epoch"?2:"other"};
      await assert.rejects(f.a.renew(b,wrong,g.dispatchId,500),/renew_denied/);
    }
    await assert.rejects(f.a.renew(b,h,"wrong",500),/dispatch_mismatch/);
    f.setTime(1200); assert.equal((await f.a.renew(b,h,g.dispatchId,500)).grant.leaseUntil,1700);
    f.setTime(1700); assert.equal((await f.a.renew(b,h,g.dispatchId,500)).grant.state,"unknown");
  } finally {f.close();}
});
test("binding, content mutation, approval withdrawal, and queued run fail closed",async()=>{
  const f=fixture(); try {
    await assert.rejects(f.a.issueForDispatch({...b,userId:"other"},"dispatch"),/binding_mismatch/);
    const g=await f.a.issueForDispatch(b,"dispatch");
    f.setManifest({...manifest,outputs:["changed"]});
    await assert.rejects(f.a.issueForDispatch(b,"dispatch"),/approved_content_changed/);
    await assert.rejects(f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500),/approved_content_changed/);
    f.setManifest(manifest);
    await assert.rejects(f.a.claim(b,h,g.dispatchId,"b".repeat(64),500),/digest_mismatch/);
    f.first.exec("UPDATE AgentRun SET status='queued'");
    await assert.rejects(f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500),/dispatch_lease_invalid/);
    f.first.exec("UPDATE AgentRun SET status='running'; UPDATE AgentPlanRevision SET status='draft'");
    await assert.rejects(f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500),/dispatch_lease_invalid/);
  } finally {f.close();}
});

test("dispatch turnover, replay and competing claims retain one start",async()=>{
 const f=fixture(); try {
  const [g,g2]=await Promise.all([f.a.issueForDispatch(b,"dispatch"),f.c.issueForDispatch(b,"dispatch")]);
  assert.equal(g.dispatchId,g2.dispatchId); assert.equal("nodeLeaseHash" in g,false);
  f.first.exec("UPDATE AgentRun SET workerLeaseToken='new'");
  const n=await f.a.issueForDispatch(b,"new"); assert.notEqual(n.dispatchId,g.dispatchId);
  await assert.rejects(f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500),/dispatch_mismatch/);
  const attempts=await Promise.allSettled([f.a.claim(b,h,n.dispatchId,n.approvedContentDigest,500),f.c.claim(b,{...h,executionId:"other"},n.dispatchId,n.approvedContentDigest,500)]);
  assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1);
  const winner=attempts.find(x=>x.status==="fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof f.a.claim>>>;
  const holder=winner.value.grant as Holder; assert.equal(winner.value.action,"start");
  assert.equal((await f.a.claim(b,holder,n.dispatchId,n.approvedContentDigest,500)).action,"reconcile");
  await assert.rejects(f.a.issueForDispatch(b,"new"),/grant_not_issuable/);
 } finally { f.close(); }
});
test("authority loss commits unknown and holder can inspect without current approval",async()=>{
 for(const cause of ["turnover","cancel","content","expiry"]) { const f=fixture(); try {
  const g=await f.a.issueForDispatch(b,"dispatch"); await f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500);
  if(cause==="turnover") f.first.exec("UPDATE AgentRun SET workerLeaseToken='other'");
  if(cause==="cancel") f.first.exec("UPDATE AgentRun SET cancelRequestedAt=1");
  if(cause==="content") f.setManifest({...manifest,outputs:["changed"]});
  if(cause==="expiry") f.setTime(1500);
  const r=await f.a.renew(b,h,g.dispatchId,500); assert.equal(r.action,"stop_required"); assert.equal(r.grant.state,"unknown");
  assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"unknown");
  f.first.exec("UPDATE AgentRun SET approvedPlanRevisionId='other'");
  const status=await f.a.holderStatus(b,h,g.dispatchId); assert.equal(status.state,"unknown"); assert.equal(status.authority,false);
  await assert.rejects(f.a.holderStatus(b,{...h,instance:"wrong"},g.dispatchId),/holder_mismatch/);
  assert.equal((await f.a.renew(b,h,g.dispatchId,500)).action,"stop_required");
 } finally {f.close();} }
});
test("readiness rejects old and constraint-stripped tables",async()=>{
 const f=fixture(); try {
  f.first.exec("DROP TABLE AgentExecutionGrant; CREATE TABLE AgentExecutionGrant(runId TEXT)");
  await assert.rejects(f.a.issueForDispatch(b,"dispatch"),/grant_schema_not_ready/);
  f.first.exec("DROP TABLE AgentExecutionGrant; "+EXECUTION_GRANT_SQLITE_DDL.replace("CHECK(state IN ('issued','claimed','terminal','unknown'))", ""));
  await assert.rejects(f.a.issueForDispatch(b,"dispatch"),/grant_schema_not_ready/);
 } finally {f.close();}
});

test("explicit SQL matches model and a no-op Prisma db push preserves rows and checks",()=>{
 const dir=mkdtempSync(join(tmpdir(),"grant-push-test-")), path=join(dir,"owned.sqlite"), schema=join(dir,"schema.prisma");
 const sql=readFileSync(join(process.cwd(),"prisma/sql/20261102_a1_execution_grant.sql"),"utf8");
 assert.equal(sql.replaceAll("\r\n","\n").trim(), EXECUTION_GRANT_SQLITE_DDL.trim()+";");
 const tail=readFileSync(join(process.cwd(),"prisma/schema.prisma"),"utf8").split("model AgentExecutionGrant {")[1];
 assert.ok(tail);
 // Take only this model's block: later models in the schema reference model
 // types (e.g. User) that are declared earlier, and copying the tail verbatim
 // into a one-model schema makes `prisma db push` fail with P1012.
 const model=tail.split(/\n(?:model|enum|type|datasource|generator) /)[0];
 assert.ok(model.includes("}")); writeFileSync(schema,`datasource db {\n provider = "sqlite"\n url = env("DATABASE_URL")\n}\nmodel AgentExecutionGrant {${model}`);
 const db=new DatabaseSync(path); try {
  db.exec(sql); db.exec("INSERT INTO AgentExecutionGrant(runId,revisionId,userId,projectId,approvedContentDigest,manifestJson,dispatchId,nodeLeaseHash,state) VALUES ('r','v','u','p','d','m','i','h','issued')");
  const before=db.prepare("SELECT sql FROM sqlite_master WHERE name='AgentExecutionGrant'").get()!.sql;
  const result=spawnSync(process.execPath,[join(process.cwd(),"node_modules/prisma/build/index.js"),"db","push","--skip-generate","--schema",schema],{env:{...process.env,DATABASE_URL:`file:${path.replaceAll("\\","/")}`},encoding:"utf8",timeout:60000});
  assert.equal(result.status,0,result.stderr);
  assert.equal(db.prepare("SELECT count(*) AS n FROM AgentExecutionGrant").get()!.n,1);
  assert.equal(db.prepare("SELECT sql FROM sqlite_master WHERE name='AgentExecutionGrant'").get()!.sql,before);
 } finally { db.close(); rmSync(dir,{recursive:true}); }
});


test("status commits authority loss before restoration and rejects wrong holder without mutation",async()=>{
 for(const cause of ["turnover","content","expiry"]) { const f=fixture(); try {
  const g=await f.a.issueForDispatch(b,"dispatch"); await f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500);
  if(cause==="turnover") f.first.exec("UPDATE AgentRun SET workerLeaseToken='other'");
  if(cause==="content") f.setManifest({...manifest,outputs:["changed"]});
  if(cause==="expiry") f.setTime(1500);
  await assert.rejects(f.a.holderStatus(b,{...h,instance:"wrong"},g.dispatchId),/holder_mismatch/);
  await assert.rejects(f.a.holderStatus(b,h,"wrong"),/dispatch_mismatch/);
  await assert.rejects(f.a.renew(b,{...h,instance:"wrong"},g.dispatchId,500),/renew_denied/);
  assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"claimed");
  const status=await f.a.holderStatus(b,h,g.dispatchId); assert.equal(status.authority,false); assert.equal(status.state,"unknown");
  f.first.exec("UPDATE AgentRun SET workerLeaseToken='dispatch'"); f.setManifest(manifest); f.setTime(1000);
  assert.equal((await f.a.holderStatus(b,h,g.dispatchId)).state,"unknown");
  assert.equal((await f.a.renew(b,h,g.dispatchId,500)).action,"stop_required");
 } finally {f.close();} }
});
test("missing run or revision still commits unknown for an authenticated holder",async()=>{
 for(const missing of ["run","revision"]) for(const operation of ["status","renew"]) { const f=fixture(); try {
  const g=await f.a.issueForDispatch(b,"dispatch"); await f.a.claim(b,h,g.dispatchId,g.approvedContentDigest,500);
  f.first.exec(missing==="run" ? "DELETE FROM AgentRun" : "DELETE FROM AgentPlanRevision");
  await assert.rejects(f.a.holderStatus(b,{...h,instance:"wrong"},g.dispatchId),/holder_mismatch/);
  await assert.rejects(f.a.renew(b,h,"wrong",500),/dispatch_mismatch/);
  assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"claimed");
  if(operation==="status") {const result=await f.a.holderStatus(b,h,g.dispatchId); assert.equal(result.state,"unknown"); assert.equal(result.authority,false);}
  else assert.equal((await f.a.renew(b,h,g.dispatchId,500)).action,"stop_required");
  assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"unknown");
 } finally {f.close();} }
});

test("claim before close blocks preparation; close before claim fences new starts permanently",async()=>{
 for(const claimFirst of [true,false]) {const f=fixture();try {
  const grant=await f.a.issueForDispatch(b,"dispatch");
  if(claimFirst) assert.equal((await f.a.claim(b,h,grant.dispatchId,grant.approvedContentDigest,500)).action,"start");
  f.first.exec("UPDATE AgentRun SET status='completed'");
  const database=adapter(f.second);
  await database.transaction(async tx=>{const rev=await runtimeRevisionSetDigest(tx,b.runId);
   // Synthetic evidence tests interlocking, not real termination.
   await tx.execute("INSERT INTO RuntimeBillingCloseEvidence VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",b.runId,"job1","bill1","dispatch-grant-v1","completed","settle",40,"test",rev,"a".repeat(64),"local","","b".repeat(64),"c".repeat(64));});
  if(claimFirst) {
   await assert.rejects(database.transaction(tx=>prepareRuntimeClose(tx,b.runId)),/execution_active_or_unknown/);
   assert.equal(f.first.prepare("SELECT count(*) AS n FROM RuntimeBillingCloseIntent").get()!.n,0);
  } else {
   const intent=await database.transaction(tx=>prepareRuntimeClose(tx,b.runId));
   await database.transaction(tx=>completeRuntimeClose(tx,intent));
   f.first.exec("UPDATE AgentRun SET status='running',workerLeaseToken='other'");
   await assert.rejects(f.a.issueForDispatch(b,"other"),/runtime_close_fenced/);
   await assert.rejects(f.a.claim(b,h,grant.dispatchId,grant.approvedContentDigest,500),/runtime_close_fenced/);
   const b2={...b,revisionId:'rev2'};const m2={...manifest,revisionId:'rev2',revision:2};
   f.first.exec("INSERT INTO AgentPlanRevision SELECT 'rev2',runId,status,approvedByUserId,approvedAt,planJson,budgetJson,inputHash,2 FROM AgentPlanRevision; UPDATE AgentRun SET approvedPlanRevisionId='rev2'");f.setManifest(m2);
   await assert.rejects(f.a.issueForDispatch(b2,"other"),/runtime_close_fenced/);
   assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant WHERE revisionId='rev1'").get()!.state,"issued");
  }
 }finally{f.close();}}
});
test("missing close schema blocks issue and first claim but existing holder can stop and inspect",async()=>{
 const f=fixture();try {
  const grant=await f.a.issueForDispatch(b,"dispatch");f.first.exec("DROP TABLE RuntimeBillingCloseIntent");
  await assert.rejects(f.a.issueForDispatch(b,"dispatch"),/close_schema_not_ready/);
  await assert.rejects(f.a.claim(b,h,grant.dispatchId,grant.approvedContentDigest,500),/close_schema_not_ready/);
  f.first.exec(CLOSE_INTENT_DDL);for(const ddl of CLOSE_INDEX_DDLS) f.first.exec(ddl);
  await f.a.claim(b,h,grant.dispatchId,grant.approvedContentDigest,500);f.first.exec("DROP TABLE RuntimeBillingCloseIntent; UPDATE AgentRun SET cancelRequestedAt=1");
  assert.equal((await f.a.holderStatus(b,h,grant.dispatchId)).state,"unknown");
  assert.equal((await f.a.renew(b,h,grant.dispatchId,500)).action,"stop_required");
 }finally{f.close();}
});
test("dispatch and first claim require persisted runtime billing binding",async()=>{
 for(const mutation of ["UPDATE AgentRun SET billingJobId=NULL","UPDATE Job SET externalId='agent-runtime:another'","UPDATE Job SET userId='other'","DELETE FROM TaskBill"]) {const f=fixture();try {
  const grant=await f.a.issueForDispatch(b,"dispatch");f.first.exec(mutation);
  await assert.rejects(f.a.issueForDispatch(b,"dispatch"),/runtime_financial_binding_required/);
  await assert.rejects(f.a.claim(b,h,grant.dispatchId,grant.approvedContentDigest,500),/runtime_financial_binding_required/);
  assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"issued");
 }finally{f.close();}}
});
