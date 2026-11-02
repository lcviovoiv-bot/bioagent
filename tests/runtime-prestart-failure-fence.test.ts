import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { PRESTART_FENCE_DDL, PRESTART_FENCE_TRIGGERS, assertPrestartFenceSchema, assertNoPrestartFence, sealPrestartFailure } from "../src/lib/agent/runtime/runtime-prestart-failure-close";
import type { GrantSql } from "../src/lib/agent/runtime/a1-execution-grant-store";
import { EXECUTION_GRANT_SQLITE_DDL } from "../src/lib/agent/runtime/a1-execution-grant-schema";
import { OUTCOME_DISPATCH_DDL } from "../src/lib/agent/runtime/runtime-execution-outcome-store";

function adapter(db: DatabaseSync): GrantSql {
  return {
    async execute(sql, ...values) { return Number(db.prepare(sql).run(...values).changes); },
    async query<T>(sql: string, ...values: (string | number | null)[]) { return db.prepare(sql).all(...values) as T[]; },
  };
}
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "prestart-fence-"));
  const path = join(dir, "test.sqlite");
  const db = new DatabaseSync(path);
  db.exec(readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"), "utf8"));
  db.exec(EXECUTION_GRANT_SQLITE_DDL);
  db.exec(OUTCOME_DISPATCH_DDL);
  db.exec("CREATE TABLE RuntimeBillingCloseIntent (runId TEXT)");
  db.exec(PRESTART_FENCE_DDL);
  for (const sql of PRESTART_FENCE_TRIGGERS) db.exec(sql);
  return { db, path, close() { db.close(); rmSync(dir, { recursive: true, force: true }); } };
}
function receipt(db: DatabaseSync, id: string, run: string, status = "issued") {
  db.prepare(`INSERT INTO AgentModelRegistrationReceipt
   (receiptId,runId,revisionId,policyHash,model,configVersion,receiptToken,payloadJson,issuedAt,validUntil,status)
   VALUES (?,?, 'revision','policy','model',1,?,'{}','2026-01-01','2099-01-01',?)`).run(id, run, `token-${id}`, status);
}
function fence(db: DatabaseSync, run: string, id = `fence-${run}`) {
  db.prepare("INSERT INTO RuntimePrestartFailureFence (runId,fenceId,userId,projectId,leaseTokenHash,inventoryJson,inventoryDigest,reason,createdAtMs,protocol) VALUES (?,?,'user','project',?,'{}',?,'prestart_failure',123,'runtime-prestart-fence-v1')").run(run, id, "a".repeat(64), "b".repeat(64));
}
function grant(db: DatabaseSync, run: string, revision: string, dispatch: string, state = "issued") {
  db.prepare(`INSERT INTO AgentExecutionGrant(runId,revisionId,userId,projectId,approvedContentDigest,manifestJson,dispatchId,nodeLeaseHash,state,executionId,instance,startNonce,epoch,leaseUntil)
    VALUES (?,?, 'user','project',?,'{}',?,? ,?,?,?,?,?,?)`).run(run,revision,"a".repeat(64),dispatch,"b".repeat(64),state,...(state === "claimed" ? ["execution","instance","nonce",1,1000] : [null,null,null,null,null]));
}
function dispatch(db: DatabaseSync, run: string, revision: string, id: string) {
  db.prepare(`INSERT INTO RuntimeExecutionOutcomeDispatchBinding VALUES (?,?,?,1,'user','project',?,?,'deployment','signer','kid',?,'execution','instance','nonce',1)`)
    .run(run,revision,id,"a".repeat(64),"b".repeat(64),"c".repeat(64));
}

test("fence DDL is idempotent, validated and immutable, including replacement", async () => {
  const f = fixture();
  try {
    f.db.exec(PRESTART_FENCE_DDL);
    for (const sql of PRESTART_FENCE_TRIGGERS) f.db.exec(sql);
    await assertPrestartFenceSchema(adapter(f.db));
    fence(f.db, "run-a");
    assert.throws(() => f.db.exec("UPDATE RuntimePrestartFailureFence SET createdAtMs=124 WHERE runId='run-a'"));
    assert.throws(() => f.db.exec("DELETE FROM RuntimePrestartFailureFence WHERE runId='run-a'"));
    assert.throws(() => f.db.exec("INSERT OR REPLACE INTO RuntimePrestartFailureFence SELECT runId,'different',userId,projectId,leaseTokenHash,inventoryJson,inventoryDigest,reason,createdAtMs,protocol FROM RuntimePrestartFailureFence WHERE runId='run-a'"));
    assert.throws(() => f.db.exec("INSERT OR REPLACE INTO RuntimePrestartFailureFence SELECT 'run-b',fenceId,userId,projectId,leaseTokenHash,inventoryJson,inventoryDigest,reason,createdAtMs,protocol FROM RuntimePrestartFailureFence WHERE runId='run-a'"));
    f.db.exec("PRAGMA recursive_triggers=OFF");
    assert.throws(() => f.db.exec("INSERT OR REPLACE INTO RuntimePrestartFailureFence SELECT rowid,'run-b','different',userId,projectId,leaseTokenHash,inventoryJson,inventoryDigest,reason,createdAtMs,protocol FROM RuntimePrestartFailureFence WHERE runId='run-a'"));
    assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM RuntimePrestartFailureFence WHERE runId='run-a'").get() as {n:number}).n,1);
    await assert.rejects(assertNoPrestartFence(adapter(f.db), "run-a"));
    await assertNoPrestartFence(adapter(f.db), "run-b");
    f.db.exec("DROP TRIGGER " + PRESTART_FENCE_TRIGGERS[0].match(/TRIGGER\s+(?:IF NOT EXISTS\s+)?["`\[]?(\w+)/i)![1]);
    await assert.rejects(assertPrestartFenceSchema(adapter(f.db)));
  } finally { f.close(); }
});

test("receipt mutations reject either fenced run, including REPLACE into an open run", () => {
  const f = fixture();
  try {
    receipt(f.db, "old", "closed", "reserved");
    receipt(f.db, "open", "open");
    fence(f.db, "closed");
    assert.throws(() => receipt(f.db, "new", "closed"));
    assert.throws(() => f.db.exec("UPDATE AgentModelRegistrationReceipt SET status='revoked' WHERE receiptId='old'"));
    assert.throws(() => f.db.exec("DELETE FROM AgentModelRegistrationReceipt WHERE receiptId='old'"));
    assert.throws(() => f.db.exec("UPDATE AgentModelRegistrationReceipt SET runId='closed' WHERE receiptId='open'"));
    assert.throws(() => f.db.exec(`INSERT OR REPLACE INTO AgentModelRegistrationReceipt
      (receiptId,runId,revisionId,policyHash,model,configVersion,receiptToken,payloadJson,issuedAt,validUntil)
      VALUES ('old','open','revision','policy','model',1,'new-token','{}','2026-01-01','2099-01-01')`));
    f.db.exec("PRAGMA recursive_triggers=OFF");
    assert.throws(() => f.db.exec(`INSERT OR REPLACE INTO AgentModelRegistrationReceipt
      (rowid,receiptId,runId,revisionId,policyHash,model,configVersion,receiptToken,payloadJson,issuedAt,validUntil)
      SELECT rowid,'different','open',revisionId,policyHash,model,configVersion,'new-token',payloadJson,issuedAt,validUntil FROM AgentModelRegistrationReceipt WHERE receiptId='old'`));
    assert.throws(() => f.db.exec("UPDATE OR REPLACE AgentModelRegistrationReceipt SET rowid=(SELECT rowid FROM AgentModelRegistrationReceipt WHERE receiptId='old') WHERE receiptId='open'"));
    // A legacy deployment might lack the older identity trigger; test the
    // prestart guard independently against a primary-key conflict replacement.
    f.db.exec("DROP TRIGGER AgentModelRegistrationReceipt_identity_immutable");
    assert.throws(() => f.db.exec("UPDATE OR REPLACE AgentModelRegistrationReceipt SET receiptId='old' WHERE receiptId='open'"));
    assert.equal((f.db.prepare("SELECT runId FROM AgentModelRegistrationReceipt WHERE receiptId='old'").get() as {runId:string}).runId, "closed");
    assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM AgentModelRegistrationReceipt WHERE receiptId='open'").get() as {n:number}).n,1);
    f.db.exec("UPDATE AgentModelRegistrationReceipt SET status='reserved' WHERE receiptId='open'");
  } finally { f.close(); }
});

test("two SQLite writers serialize a receipt reservation against fence insertion", () => {
  const f = fixture();
  const second = new DatabaseSync(f.path);
  try {
    receipt(f.db, "old", "run-a");
    f.db.exec("BEGIN IMMEDIATE");
    f.db.exec("UPDATE AgentModelRegistrationReceipt SET status='revoked', revokedAt='2026-01-01' WHERE runId='run-a'");
    fence(f.db, "run-a");
    assert.throws(() => second.exec("BEGIN IMMEDIATE"), /locked|busy/i);
    f.db.exec("COMMIT");
    second.exec("BEGIN IMMEDIATE");
    assert.throws(() => second.exec("UPDATE AgentModelRegistrationReceipt SET status='reserved' WHERE receiptId='old'"));
    assert.throws(() => receipt(second, "new", "run-a"));
    second.exec("ROLLBACK");
    assert.equal((f.db.prepare("SELECT status FROM AgentModelRegistrationReceipt WHERE receiptId='old'").get() as {status:string}).status, "revoked");
  } finally { try { second.close(); } finally { f.close(); } }
});

test("fenced runs reject new grant and dispatch admission while allowing grant withdrawal", () => {
  const f = fixture();
  try {
    grant(f.db,"closed","rev","dispatch");
    grant(f.db,"closed","claimed","dispatch-claimed","claimed");
    dispatch(f.db,"closed","rev","dispatch");
    grant(f.db,"open","rev","dispatch-open");
    dispatch(f.db,"open","rev","dispatch-open");
    fence(f.db,"closed");
    f.db.exec("PRAGMA recursive_triggers=OFF");
    assert.throws(() => f.db.exec("UPDATE OR REPLACE AgentExecutionGrant SET rowid=(SELECT rowid FROM AgentExecutionGrant WHERE runId='closed' AND revisionId='rev') WHERE runId='open'"));
    assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM AgentExecutionGrant WHERE runId='closed'").get() as {n:number}).n,2);
    // No OUTCOME_TRIGGERS are installed in this fixture: the fence guard itself
    // must prevent an open row from replacing the closed binding by rowid.
    assert.throws(() => f.db.exec("UPDATE OR REPLACE RuntimeExecutionOutcomeDispatchBinding SET rowid=(SELECT rowid FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId='closed') WHERE runId='open'"));
    assert.equal((f.db.prepare("SELECT executionId FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId='closed'").get() as {executionId:string}).executionId,"execution");
    assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId='open'").get() as {n:number}).n,1);
    assert.throws(() => f.db.exec("DELETE FROM RuntimePrestartFailureFence WHERE runId='closed'"));
    assert.throws(() => f.db.exec("UPDATE RuntimePrestartFailureFence SET runId='open' WHERE runId='closed'"));
    assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM RuntimePrestartFailureFence WHERE runId='closed'").get() as {n:number}).n,1);
    assert.throws(() => grant(f.db,"closed","new-rev","new-dispatch"));
    assert.throws(() => dispatch(f.db,"closed","new-rev","new-dispatch"));
    assert.throws(() => f.db.exec("UPDATE AgentExecutionGrant SET state='claimed',executionId='x',instance='i',startNonce='n',epoch=1,leaseUntil=1000 WHERE runId='closed' AND revisionId='rev'"));
    assert.throws(() => f.db.exec("UPDATE AgentExecutionGrant SET leaseUntil=2000 WHERE runId='closed' AND revisionId='claimed'"));
    assert.throws(() => f.db.exec("UPDATE AgentExecutionGrant SET instance='other' WHERE runId='closed' AND revisionId='claimed'"));
    assert.throws(() => f.db.exec("UPDATE AgentExecutionGrant SET dispatchId='other' WHERE runId='closed' AND revisionId='claimed'"));
    assert.throws(() => f.db.exec("UPDATE RuntimeExecutionOutcomeDispatchBinding SET executionId='other' WHERE runId='closed'"));
    assert.throws(() => f.db.exec("DELETE FROM RuntimeExecutionOutcomeDispatchBinding WHERE runId='closed'"));
    f.db.exec("UPDATE AgentExecutionGrant SET state='terminal',terminalReason='withdrawn',cancelPending=1 WHERE runId='closed' AND revisionId='rev'");
    f.db.exec("UPDATE AgentExecutionGrant SET state='unknown',cancelPending=1 WHERE runId='closed' AND revisionId='claimed'");
    assert.deepEqual(f.db.prepare("SELECT state,cancelPending FROM AgentExecutionGrant WHERE runId='closed' ORDER BY revisionId").all().map(row => [row.state,row.cancelPending]),[["unknown",1],["terminal",1]]);
    f.db.exec("UPDATE AgentExecutionGrant SET cancelPending=1 WHERE runId='open'");
  } finally { f.close(); }
});

test("closing revokes existing receipts before fencing and reports unknown external effects", async () => {
  const f = fixture();
  try {
    f.db.exec(`CREATE TABLE AgentRun (id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,workerLeaseToken TEXT,workerLeaseUntil INTEGER)`);
    f.db.exec("INSERT INTO AgentRun VALUES ('run-a','user','project','running','lease',1000)");
    grant(f.db,"run-a","rev","dispatch","claimed");
    dispatch(f.db,"run-a","rev","dispatch");
    receipt(f.db, "issued", "run-a");
    // A reservation may have preceded this transaction; it says nothing about
    // whether its external effect occurred.
    receipt(f.db, "already-reserved", "run-a", "reserved");
    f.db.exec("UPDATE AgentModelRegistrationReceipt SET consumedAt=100, reservedUntil=200 WHERE receiptId='already-reserved'");
    f.db.exec("BEGIN IMMEDIATE");
    const result = await sealPrestartFailure(adapter(f.db), {runId:"run-a",userId:"user",projectId:"project",fenceId:"a".repeat(64),workerLeaseToken:"lease"}, () => 123);
    f.db.exec("COMMIT");
    assert.equal(result.fenceId, "a".repeat(64));
    assert.equal(result.revokedReceipts, 2);
    assert.equal(result.externalHighWater, "unknown");
    assert.equal(result.financialEvidence, false);
    assert.equal(result.hadUnresolvedExecution, true);
    assert.equal(result.replayed, false);
    const row = f.db.prepare("SELECT * FROM RuntimePrestartFailureFence WHERE runId='run-a'").get() as Record<string, string>;
    const inventory = JSON.parse(row.inventoryJson);
    assert.equal(row.inventoryDigest, createHash("sha256").update(row.inventoryJson).digest("hex"));
    assert.equal(result.inventoryDigest, row.inventoryDigest);
    assert.equal(row.leaseTokenHash, createHash("sha256").update("lease").digest("hex"));
    assert.deepEqual(inventory.outbox, {protocol:"prestart-issuer-close-v1",requestId:"a".repeat(64),state:"pending"});
    assert.equal(inventory.externalHighWater, "unknown");
    assert.equal(inventory.financialEvidence, false);
    assert.deepEqual(inventory.grants, [{revisionId:"rev",dispatchId:"dispatch",state:"claimed"}]);
    assert.deepEqual(inventory.dispatches, [{revisionId:"rev",dispatchId:"dispatch",executionId:"execution",epoch:1}]);
    assert.deepEqual(inventory.receipts.map((r: {receiptId:string}) => r.receiptId), ["already-reserved", "issued"]);
    assert.equal(inventory.receipts[0].status, "reserved");
    assert.equal(inventory.receipts[0].consumedAtMs, 100);
    assert.equal(inventory.receipts[0].reservedUntilMs, 200);
    assert.equal(inventory.receipts[0].tokenDigest, createHash("sha256").update("token-already-reserved").digest("hex"));
    assert.equal(row.inventoryJson.includes("token-already-reserved"), false);
    const input = {runId:"run-a",userId:"user",projectId:"project",fenceId:"a".repeat(64),workerLeaseToken:"lease"};
    f.db.exec("BEGIN IMMEDIATE");
    const replay = await sealPrestartFailure(adapter(f.db), input, () => 123);
    f.db.exec("COMMIT");
    assert.deepEqual(replay, {...result, replayed:true});
    f.db.exec("BEGIN IMMEDIATE");
    await assert.rejects(sealPrestartFailure(adapter(f.db), {...input, fenceId:"b".repeat(64)}, () => 123));
    await assert.rejects(sealPrestartFailure(adapter(f.db), {...input, workerLeaseToken:"other"}, () => 123));
    await assert.rejects(sealPrestartFailure(adapter(f.db), {...input, projectId:"other"}, () => 123));
    f.db.exec("ROLLBACK");
    assert.deepEqual(f.db.prepare("SELECT status FROM AgentModelRegistrationReceipt ORDER BY receiptId").all().map((row) => row.status), ["revoked", "revoked"]);
    assert.throws(() => receipt(f.db, "reissue", "run-a"));
    assert.throws(() => f.db.exec("UPDATE AgentModelRegistrationReceipt SET status='reserved' WHERE receiptId='issued'"));
  } finally { f.close(); }
});

test("existing billing close intent blocks fencing without changing receipts", async () => {
  const f = fixture();
  try {
    f.db.exec("CREATE TABLE AgentRun (id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,workerLeaseToken TEXT,workerLeaseUntil INTEGER)");
    f.db.exec("INSERT INTO AgentRun VALUES ('run-a','user','project','running','lease',1000)");
    f.db.exec("INSERT INTO RuntimeBillingCloseIntent VALUES ('run-a')");
    receipt(f.db,"receipt","run-a");
    f.db.exec("BEGIN IMMEDIATE");
    await assert.rejects(sealPrestartFailure(adapter(f.db), {runId:"run-a",userId:"user",projectId:"project",workerLeaseToken:"lease",fenceId:"a".repeat(64)}, () => 123));
    f.db.exec("ROLLBACK");
    assert.equal((f.db.prepare("SELECT status FROM AgentModelRegistrationReceipt WHERE receiptId='receipt'").get() as {status:string}).status,"issued");
    assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM RuntimePrestartFailureFence").get() as {n:number}).n,0);
  } finally { f.close(); }
});

for (const failure of ["fence insert", "grant withdrawal"] as const) test(`transaction rolls back on injected ${failure} failure`, async () => {
  const f = fixture();
  try {
    f.db.exec("CREATE TABLE AgentRun (id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,workerLeaseToken TEXT,workerLeaseUntil INTEGER)");
    f.db.exec("INSERT INTO AgentRun VALUES ('run-a','user','project','running','lease',1000)");
    receipt(f.db,"receipt","run-a");
    grant(f.db,"run-a","rev","dispatch");
    if (failure === "fence insert") {
      f.db.exec("CREATE TRIGGER test_fail_fence BEFORE INSERT ON RuntimePrestartFailureFence BEGIN SELECT RAISE(ABORT,'injected fence failure'); END");
    } else {
      f.db.exec("CREATE TRIGGER test_fail_grant BEFORE UPDATE ON AgentExecutionGrant BEGIN SELECT RAISE(ABORT,'injected grant failure'); END");
    }
    f.db.exec("BEGIN IMMEDIATE");
    await assert.rejects(sealPrestartFailure(adapter(f.db), {runId:"run-a",userId:"user",projectId:"project",workerLeaseToken:"lease",fenceId:"a".repeat(64)}, () => 123), /injected/);
    f.db.exec("ROLLBACK");
    assert.deepEqual({...f.db.prepare("SELECT status,revokedAt FROM AgentModelRegistrationReceipt WHERE receiptId='receipt'").get()}, {status:"issued",revokedAt:null});
    assert.deepEqual({...f.db.prepare("SELECT state,cancelPending,terminalReason FROM AgentExecutionGrant WHERE runId='run-a'").get()}, {state:"issued",cancelPending:0,terminalReason:null});
    assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM RuntimePrestartFailureFence").get() as {n:number}).n,0);
  } finally { f.close(); }
});


test("lease expiration after fence insert rolls back all fence effects",async()=>{
 const f=fixture();let now=100;
 try{
  f.db.exec("CREATE TABLE AgentRun (id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,workerLeaseToken TEXT,workerLeaseUntil INTEGER)");
  f.db.exec("INSERT INTO AgentRun VALUES ('run-a','user','project','running','lease',200)");receipt(f.db,'receipt','run-a');grant(f.db,'run-a','rev','dispatch');
  const real=adapter(f.db);const tx:GrantSql={...real,async execute(sql,...values){const result=await real.execute(sql,...values);if(sql.startsWith('INSERT INTO RuntimePrestartFailureFence'))now=201;return result;}};
  f.db.exec('BEGIN IMMEDIATE');await assert.rejects(sealPrestartFailure(tx,{runId:'run-a',userId:'user',projectId:'project',workerLeaseToken:'lease',fenceId:'a'.repeat(64)},()=>now),/prestart_run_not_authorized/);f.db.exec('ROLLBACK');
  assert.equal((f.db.prepare("SELECT COUNT(*) AS n FROM RuntimePrestartFailureFence").get() as {n:number}).n,0);
  assert.equal((f.db.prepare("SELECT status FROM AgentModelRegistrationReceipt WHERE receiptId='receipt'").get() as {status:string}).status,'issued');
  assert.equal((f.db.prepare("SELECT state FROM AgentExecutionGrant WHERE runId='run-a'").get() as {state:string}).state,'issued');
 }finally{f.close();}
});
