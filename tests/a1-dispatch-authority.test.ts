import { CLOSING_SEAL_DDL,CLOSING_SEAL_TRIGGERS } from "../src/lib/agent/runtime/a1-closing-seal-schema";
import { prepareA1Dispatch, DISPATCH_EPOCH_DDL, DISPATCH_EPOCH_TRIGGERS } from "../src/lib/agent/runtime/a1-dispatch-authority";
import { OUTCOME_DISPATCH_DDL, OUTCOME_RECEIPT_DDL, OUTCOME_TRIGGERS } from "../src/lib/agent/runtime/runtime-execution-outcome-store";
import { PROVENANCE_DDL, PROVENANCE_TRIGGERS } from "../src/lib/agent/runtime/runtime-execution-provenance";
import { CLOSE_EVIDENCE_DDL, CLOSE_INTENT_DDL, CLOSE_INDEX_DDLS, prepareRuntimeClose, completeRuntimeClose, runtimeRevisionSetDigest } from "../src/lib/agent/runtime/runtime-billing-close-intent";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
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
  first.exec(OUTCOME_DISPATCH_DDL); first.exec(OUTCOME_RECEIPT_DDL); for(const ddl of OUTCOME_TRIGGERS) first.exec(ddl);
  first.exec(readFileSync(join(process.cwd(),"prisma/sql/20261030_a1_registration_receipt.sql"),"utf8"));
  first.exec(readFileSync(join(process.cwd(),"prisma/sql/20261102_runtime_prestart_failure_fence.sql"),"utf8"));
  first.exec(DISPATCH_EPOCH_DDL); first.exec("INSERT INTO A1DispatchEpoch VALUES(1,0)"); for(const ddl of DISPATCH_EPOCH_TRIGGERS) first.exec(ddl);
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
  return { a,c,first,second,resolver,path:join(dir,"grant.sqlite"),setTime:(v:number)=>{now=v;},setManifest:(v:ApprovedContent)=>{current=v;},
    close:()=>{second.close(); first.close(); rmSync(dir,{recursive:true});} };
}


const keys=generateKeyPairSync("ec",{namedCurve:"prime256v1",publicKeyEncoding:{type:"spki",format:"pem"},privateKeyEncoding:{type:"pkcs8",format:"pem"}});
const principal={id:"principal1",instance:"instance1",deploymentId:"deployment1",signerId:"signer1",kid:"outcome1",outcomeKeyFingerprint:sha};
function deps(f:ReturnType<typeof fixture>,db=f.first) {
 return {db:adapter(db),store:(scoped:GrantDatabase)=>new ExecutionGrantStore(scoped,f.resolver,()=>1000),
  assertFunded:async()=>undefined, // Pure writer fixture; real funding authority is exercised by a1-dispatch-worker.
  principal:async()=>principal,signingKey:async()=>({kid:"control1",issuer:"node",audience:"python",publicKeyPem:keys.publicKey,privateKeyPem:keys.privateKey,notBeforeMs:0,notAfterMs:100_000}),now:()=>1000};
}
test("atomic issue/binding with persistent holder; concurrent retries reuse exact holder",async()=>{
 const f=fixture();try{
  const [a,c]=await Promise.all([prepareA1Dispatch(deps(f),b,"dispatch",sha),prepareA1Dispatch(deps(f,f.second),b,"dispatch",sha)]);
  assert.deepEqual(a.holder,c.holder);assert.equal(a.dispatchId,c.dispatchId);
  assert.match(a.ticket,/^BAEG2\./);assert.equal(f.first.prepare("SELECT epoch FROM A1DispatchEpoch").get()!.epoch,1);
  assert.equal(f.first.prepare("SELECT state FROM RuntimeExecutionProvenance").get()!.state,"pristine");
  await assert.rejects(prepareA1Dispatch(deps(f),b,"dispatch","b".repeat(64)),/dispatch_binding_conflict/);
 }finally{f.close();}
});
test("binding insert crash rolls back issuance and epoch",async()=>{
 const f=fixture();try{
  f.first.exec("CREATE TRIGGER injected_crash BEFORE INSERT ON RuntimeExecutionOutcomeDispatchBinding BEGIN SELECT RAISE(ABORT,'injected_crash'); END");
  await assert.rejects(prepareA1Dispatch(deps(f),b,"dispatch",sha),/injected_crash/);
  assert.equal(f.first.prepare("SELECT count(*) AS n FROM AgentExecutionGrant").get()!.n,0);
  assert.equal(f.first.prepare("SELECT epoch FROM A1DispatchEpoch").get()!.epoch,0);
 }finally{f.close();}
});
test("Node lease rotation changes dispatch and holder; old holder cannot claim",async()=>{
 const f=fixture();try{
  const a=await prepareA1Dispatch(deps(f),b,"dispatch",sha);
  f.first.exec("UPDATE AgentRun SET workerLeaseToken='newlease'");
  await assert.rejects(prepareA1Dispatch(deps(f),b,"dispatch",sha),/dispatch_lease_invalid/);
  const c=await prepareA1Dispatch(deps(f),b,"newlease",sha);
  assert.notEqual(a.dispatchId,c.dispatchId);assert.notEqual(a.holder.executionId,c.holder.executionId);assert.equal(c.holder.epoch,2);
  await assert.rejects(f.a.claim(b,a.holder,a.dispatchId,a.approvedContentDigest,500),/dispatch_mismatch/);
 }finally{f.close();}
});
test("claimed and unknown grants cannot issue a new holder or epoch",async()=>{
 const f=fixture();try{
  const a=await prepareA1Dispatch(deps(f),b,"dispatch",sha);
  await f.a.claim(b,a.holder,a.dispatchId,a.approvedContentDigest,500);
  await assert.rejects(prepareA1Dispatch(deps(f),b,"dispatch",sha),/grant_not_issuable/);
  f.first.exec("UPDATE AgentExecutionGrant SET state='unknown'");
  await assert.rejects(prepareA1Dispatch(deps(f),b,"dispatch",sha),/grant_not_issuable/);
  assert.equal(f.first.prepare("SELECT epoch FROM A1DispatchEpoch").get()!.epoch,1);
 }finally{f.close();}
});
test("owner and principal identity conflicts fail closed; missing counter schema cannot issue",async()=>{
 const f=fixture();try{
  await assert.rejects(prepareA1Dispatch(deps(f),{...b,userId:"wrong"},"dispatch",sha),/binding_mismatch/);
  await prepareA1Dispatch(deps(f),b,"dispatch",sha);
  await assert.rejects(prepareA1Dispatch({...deps(f),principal:async()=>({...principal,instance:"other"})},b,"dispatch",sha),/dispatch_binding_conflict/);
  f.first.exec("DROP TRIGGER A1DispatchEpoch_no_delete");
  await assert.rejects(prepareA1Dispatch(deps(f),b,"dispatch",sha),/dispatch_epoch_schema_not_ready/);
 }finally{f.close();}
});
test("wrong signing key rolls back before issue",async()=>{
 const f=fixture();try{
  const other=generateKeyPairSync("ec",{namedCurve:"prime256v1",privateKeyEncoding:{type:"pkcs8",format:"pem"},publicKeyEncoding:{type:"spki",format:"pem"}});
  const d=deps(f);await assert.rejects(prepareA1Dispatch({...d,signingKey:async()=>({...await d.signingKey(),privateKeyPem:other.privateKey})},b,"dispatch",sha),/dispatch_signing_key_mismatch/);
  assert.equal(f.first.prepare("SELECT count(*) AS n FROM AgentExecutionGrant").get()!.n,0);
 }finally{f.close();}
});
test("signing failure after binding rolls back all writes and counter cannot rewind",async()=>{
 const f=fixture();try{
  const d=deps(f);
  await assert.rejects(prepareA1Dispatch({...d,signingKey:async()=>({...await d.signingKey(),issuer:"invalid issuer"})},b,"dispatch",sha),/execution_ticket_invalid/);
  assert.equal(f.first.prepare("SELECT count(*) AS n FROM AgentExecutionGrant").get()!.n,0);
  assert.equal(f.first.prepare("SELECT count(*) AS n FROM RuntimeExecutionOutcomeDispatchBinding").get()!.n,0);
  assert.equal(f.first.prepare("SELECT epoch FROM A1DispatchEpoch").get()!.epoch,0);
  await prepareA1Dispatch(deps(f),b,"dispatch",sha);
  for(const sql of ["UPDATE A1DispatchEpoch SET epoch=0","DELETE FROM A1DispatchEpoch","INSERT OR REPLACE INTO A1DispatchEpoch VALUES(1,0)"])assert.throws(()=>f.first.exec(sql));
 }finally{f.close();}
});
