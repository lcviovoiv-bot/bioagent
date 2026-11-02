import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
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
    cancelRequestedAt INTEGER,workerLeaseToken TEXT,workerLeaseUntil INTEGER);
    CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,status TEXT,approvedByUserId TEXT,approvedAt INTEGER,
    planJson TEXT,budgetJson TEXT,inputHash TEXT,revision INTEGER);`);
  first.exec(EXECUTION_GRANT_SQLITE_DDL);
  first.prepare("INSERT INTO AgentRun VALUES(?,?,?,?,?,NULL,?,?)").run(b.runId,b.userId,b.projectId,"running",b.revisionId,"dispatch",900_000);
  first.prepare("INSERT INTO AgentPlanRevision VALUES(?,?,?,?,?,?,?,?,?)").run(b.revisionId,b.runId,"approved",b.userId,1,"{}","{}",sha,1);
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
    const [g,g2]=await Promise.all([f.a.issue(b),f.c.issue(b)]);
    assert.equal(g.approvedContentDigest,g2.approvedContentDigest);
    assert.equal(f.first.prepare("SELECT count(*) AS n FROM AgentExecutionGrant").get()!.n,1);
    const attempts=await Promise.allSettled([f.a.claim(b,h,"dispatch",g.approvedContentDigest,500),f.c.claim(b,{...h,executionId:"exec2"},"dispatch",g.approvedContentDigest,500)]);
    assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1);
    const winner=attempts.find(x=>x.status==="fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof f.a.claim>>>;
    assert.equal(winner.value.action,"start");
    const holder=winner.value.grant as Holder;
    assert.equal((await f.a.claim(b,holder,"dispatch",g.approvedContentDigest,500)).action,"reconcile");
  } finally {f.close();}
});

test("invalid clocks roll back; unchanged duration rollback does not extend stored deadline; unknown cancel stays pending",async()=>{
  const f=fixture(); try {
    const g=await f.a.issue(b);
    for(const bad of [NaN,Infinity,-1,1.5,Number.MAX_SAFE_INTEGER]) {
      f.setTime(bad);
      await assert.rejects(f.a.claim(b,h,"dispatch",g.approvedContentDigest,500),/invalid_clock/);
      assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"issued");
    }
    f.setTime(NaN); await assert.rejects(f.a.cancel(b),/invalid_clock/);
    assert.equal(f.first.prepare("SELECT cancelRequestedAt FROM AgentRun").get()!.cancelRequestedAt,null);
    f.setTime(1000); await f.a.claim(b,h,"dispatch",g.approvedContentDigest,500);
    f.setTime(500); assert.equal((await f.a.renew(b,h,"dispatch",500)).leaseUntil,1500);
    f.setTime(1500); assert.equal((await f.a.renew(b,h,"dispatch",500)).state,"unknown");
    assert.equal((await f.c.cancel(b)).pendingCleanup,true);
    assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"unknown");
  } finally {f.close();}
});

test("another revision's claimed or unknown execution blocks issue and first claim",async()=>{
  for (const state of ["claimed","unknown"] as const) {
    const f=fixture(); try {
      const g1=await f.a.issue(b);
      await f.a.claim(b,h,"dispatch",g1.approvedContentDigest,500);
      if (state === "unknown") {
        f.setTime(1500);
        assert.equal((await f.a.renew(b,h,"dispatch",500)).state,"unknown");
      }
      const b2={...b,revisionId:"rev2"};
      const m2={...manifest,revisionId:"rev2",revision:2};
      f.first.prepare("INSERT INTO AgentPlanRevision SELECT 'rev2',runId,status,approvedByUserId,approvedAt,planJson,budgetJson,inputHash,2 FROM AgentPlanRevision").run();
      f.first.exec("UPDATE AgentRun SET approvedPlanRevisionId='rev2'");
      f.setManifest(m2);
      await assert.rejects(f.c.issue(b2),/other_revision_active/);
      assert.equal(f.first.prepare("SELECT count(*) AS n FROM AgentExecutionGrant").get()!.n,1);
      // Independently exercise claim's guard against a previously issued row.
      f.first.prepare(`INSERT INTO AgentExecutionGrant
        (runId,revisionId,userId,projectId,approvedContentDigest,manifestJson,state)
        VALUES (?,?,?,?,?,?,'issued')`).run(b2.runId,b2.revisionId,b2.userId,b2.projectId,approvedContentDigest(m2),approvedContentJson(m2));
      await assert.rejects(f.c.claim(b2,{...h,executionId:"exec2"},"dispatch",approvedContentDigest(m2),500),/other_revision_active/);
      assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant WHERE revisionId='rev2'").get()!.state,"issued");
      assert.equal(f.first.prepare("SELECT state FROM AgentExecutionGrant WHERE revisionId='rev1'").get()!.state,state);
      // Returning approval to the original holder still permits reconciliation.
      f.first.exec("UPDATE AgentRun SET approvedPlanRevisionId='rev1'"); f.setManifest(manifest);
      assert.equal((await f.a.claim(b,h,"dispatch",g1.approvedContentDigest,500)).action,"reconcile");
    } finally {f.close();}
  }
});

test("stale revision cannot report successful cancellation; current cancel includes older holders",async()=>{
  const f=fixture(); try {
    const g=await f.a.issue(b); await f.a.claim(b,h,"dispatch",g.approvedContentDigest,500);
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
    const g=await store.issue(b);
    assert.equal((await store.claim(b,h,"dispatch",g.approvedContentDigest,500)).action,"start");
    assert.equal((await store.renew(b,h,"dispatch",500)).leaseUntil,1500);
    assert.equal((await store.cancel(b)).pendingCleanup,true);
    const row=await client.agentRun.findUnique({where:{id:b.runId},select:{cancelRequestedAt:true}});
    assert.equal(row.cancelRequestedAt.getTime(),1000);
  } finally {await client.$disconnect(); f.close();}
});
test("cancel before claim blocks start; claim before cancel requires external cleanup",async()=>{
  for(const claimFirst of [false,true]) {
    const f=fixture(); try {
      const g=await f.a.issue(b);
      if(claimFirst) await f.a.claim(b,h,"dispatch",g.approvedContentDigest,500);
      assert.equal((await f.c.cancel(b)).pendingCleanup,claimFirst);
      await assert.rejects(f.a.claim(b,h,"dispatch",g.approvedContentDigest,500),/run_not_executable/);
      await assert.rejects(f.a.renew(b,h,"dispatch",500),/run_not_executable/);
      const row=f.first.prepare("SELECT * FROM AgentExecutionGrant").get()!;
      assert.equal(row.state,claimFirst?"claimed":"terminal");
      if(claimFirst) assert.equal(row.cancelPending,1);
    } finally {f.close();}
  }
});
test("lost claim response and expired lease never grant a second start",async()=>{
  const f=fixture(); try {
    const g=await f.a.issue(b);
    await f.a.claim(b,h,"dispatch",g.approvedContentDigest,500); // response discarded
    assert.equal((await f.c.claim(b,h,"dispatch",g.approvedContentDigest,500)).action,"reconcile");
    f.setTime(1500);
    const replay=await f.c.claim(b,h,"dispatch",g.approvedContentDigest,500);
    assert.equal(replay.action,"reconcile"); assert.equal(replay.grant.state,"unknown");
    await assert.rejects(f.a.claim(b,{...h,epoch:2},"dispatch",g.approvedContentDigest,500),/already_claimed/);
    await assert.rejects(f.a.renew(b,h,"dispatch",500),/renew_denied/);
  } finally {f.close();}
});
test("renew exact holder only, checks dispatch ownership and expires to unknown",async()=>{
  const f=fixture(); try {
    const g=await f.a.issue(b); await f.a.claim(b,h,"dispatch",g.approvedContentDigest,500);
    for(const key of ["executionId","instance","startNonce","epoch"] as const) {
      const wrong={...h,[key]:key==="epoch"?2:"other"};
      await assert.rejects(f.a.renew(b,wrong,"dispatch",500),/renew_denied/);
    }
    await assert.rejects(f.a.renew(b,h,"wrong",500),/dispatch_lease_invalid/);
    f.setTime(1200); assert.equal((await f.a.renew(b,h,"dispatch",500)).leaseUntil,1700);
    f.setTime(1700); assert.equal((await f.a.renew(b,h,"dispatch",500)).state,"unknown");
  } finally {f.close();}
});
test("binding, content mutation, approval withdrawal, and queued run fail closed",async()=>{
  const f=fixture(); try {
    await assert.rejects(f.a.issue({...b,userId:"other"}),/binding_mismatch/);
    const g=await f.a.issue(b);
    f.setManifest({...manifest,outputs:["changed"]});
    await assert.rejects(f.a.issue(b),/approved_content_changed/);
    await assert.rejects(f.a.claim(b,h,"dispatch",g.approvedContentDigest,500),/approved_content_changed/);
    f.setManifest(manifest);
    await assert.rejects(f.a.claim(b,h,"dispatch","b".repeat(64),500),/digest_mismatch/);
    f.first.exec("UPDATE AgentRun SET status='queued'");
    await assert.rejects(f.a.claim(b,h,"dispatch",g.approvedContentDigest,500),/run_not_executable/);
    f.first.exec("UPDATE AgentRun SET status='running'; UPDATE AgentPlanRevision SET status='draft'");
    await assert.rejects(f.a.claim(b,h,"dispatch",g.approvedContentDigest,500),/run_not_executable/);
  } finally {f.close();}
});
