import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Worker } from "node:worker_threads";
import { once } from "node:events";
import { PrismaClient } from "@prisma/client";
import { prismaGrantDatabase } from "../src/lib/agent/runtime/a1-execution-grant-store";
import { assertPrestartFenceSchema, sealPrestartFailure, withLiveReceiptLease } from "../src/lib/agent/runtime/runtime-prestart-failure-close";
import { EXECUTION_GRANT_SQLITE_DDL } from "../src/lib/agent/runtime/a1-execution-grant-schema";
import { OUTCOME_DISPATCH_DDL } from "../src/lib/agent/runtime/runtime-execution-outcome-store";

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "prestart-prisma-"));
  const path = join(dir, "isolated.sqlite");
  assert.equal(existsSync(path), false, "test must create a new empty database");
  const setup = new DatabaseSync(path);
  assert.equal((setup.prepare("SELECT COUNT(*) AS n FROM sqlite_master").get() as {n:number}).n, 0);
  setup.exec(readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"), "utf8"));
  setup.exec(EXECUTION_GRANT_SQLITE_DDL);
  setup.exec(OUTCOME_DISPATCH_DDL);
  setup.exec(`CREATE TABLE AgentRun (id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,workerLeaseToken TEXT,workerLeaseUntil INTEGER,cancelRequestedAt INTEGER);
    CREATE TABLE RuntimeBillingCloseIntent (runId TEXT);
    CREATE TABLE TestFrozenFunds (runId TEXT PRIMARY KEY, frozenFen INTEGER NOT NULL);
    INSERT INTO AgentRun VALUES ('run-a','user','project','running','lease',10000,NULL);
    INSERT INTO TestFrozenFunds VALUES ('run-a',500);
    INSERT INTO AgentModelRegistrationReceipt (receiptId,runId,revisionId,policyHash,model,configVersion,receiptToken,payloadJson,issuedAt,validUntil,status)
    VALUES ('receipt','run-a','revision','policy','model',1,'token','{}','2026-01-01','2099-01-01','issued');`);
  setup.exec(readFileSync(resolve("prisma/sql/20261102_runtime_prestart_failure_fence.sql"), "utf8"));
  setup.close();
  const url = `file:${path.replaceAll("\\", "/")}`;
  const a = new PrismaClient({datasources:{db:{url}}});
  const b = new PrismaClient({datasources:{db:{url}}});
  return {a,b,path,async close(){await a.$disconnect(); await b.$disconnect(); rmSync(dir,{recursive:true,force:true});}};
}
const sealInput = {runId:"run-a",userId:"user",projectId:"project",workerLeaseToken:"lease",fenceId:"a".repeat(64)};
const claim = (client: PrismaClient) => client.$transaction(async tx => tx.$executeRawUnsafe(
  "UPDATE AgentModelRegistrationReceipt SET status='reserved',consumedAt=?,reservedUntil=? WHERE receiptId=? AND status='issued' AND revokedAt IS NULL", 100, 200, "receipt"));
const seal = (client: PrismaClient) => prismaGrantDatabase(client).transaction(tx => sealPrestartFailure(tx,sealInput,()=>123));

for (const order of ["claim-first", "fence-first"] as const) test(`Prisma interactive transactions: ${order}`, async () => {
  const f = await fixture();
  try {
    await prismaGrantDatabase(f.a).transaction(assertPrestartFenceSchema);
    if (order === "claim-first") {
      assert.equal(await claim(f.a), 1);
      const result = await seal(f.b);
      assert.equal(result.externalHighWater, "unknown");
      assert.equal(result.financialEvidence, false);
      assert.equal(result.hadUnresolvedExecution, false);
    } else {
      const result = await seal(f.a);
      assert.equal(result.externalHighWater, "unknown");
      assert.equal(result.financialEvidence, false);
      assert.equal(result.hadUnresolvedExecution, false);
      // The CAS no longer matches after revocation; it cannot reserve.
      assert.equal(await claim(f.b), 0);
    }
    const rows = await f.b.$queryRawUnsafe<Array<{status:string;revokedAt:Date|null}>>("SELECT status,revokedAt FROM AgentModelRegistrationReceipt WHERE receiptId='receipt'");
    assert.equal(rows[0].status, "revoked");
    assert.notEqual(rows[0].revokedAt, null);
    const fences = await f.b.$queryRawUnsafe<Array<{inventoryJson:string}>>("SELECT inventoryJson FROM RuntimePrestartFailureFence WHERE runId='run-a'");
    assert.equal(fences.length, 1);
    const inventory = JSON.parse(fences[0].inventoryJson);
    assert.equal(inventory.receipts[0].status, order === "claim-first" ? "reserved" : "issued");
    assert.equal(inventory.externalHighWater, "unknown");
    assert.equal(inventory.financialEvidence, false);
    assert.equal(inventory.outbox.state, "pending");
    const replay = await seal(f.b);
    assert.equal(replay.replayed, true);
    assert.equal(replay.hadUnresolvedExecution, false);
    const funds = await f.b.$queryRawUnsafe<Array<{frozenFen:number}>>("SELECT frozenFen FROM TestFrozenFunds WHERE runId='run-a'");
    assert.equal(Number(funds[0].frozenFen), 500);
    await assert.rejects(f.b.$transaction(tx => tx.$executeRawUnsafe(`INSERT OR REPLACE INTO AgentModelRegistrationReceipt
      (receiptId,runId,revisionId,policyHash,model,configVersion,receiptToken,payloadJson,issuedAt,validUntil,status)
      VALUES ('receipt','open','revision','policy','model',1,'other','{}','2026-01-01','2099-01-01','issued')`)));
  } finally { await f.close(); }
});

// Separate SQLite workers ensure the second connection really blocks on the writer.
for (const operation of ["fence", "receipt"] as const) for (const expires of [true, false]) test(
  `writer wait rechecks lease: ${operation} ${expires ? "expires" : "remains valid"}`, async () => {
  const f = await fixture(); let holder: Worker | undefined; let client: Worker | undefined;
  try {
    const deadline=Date.now()+(expires?1000:10000);
    await f.a.$executeRawUnsafe("UPDATE AgentRun SET workerLeaseUntil=? WHERE id='run-a'",deadline);
    const workerCode=`
      const {parentPort,workerData}=require('node:worker_threads'); const {DatabaseSync}=require('node:sqlite');
      const db=new DatabaseSync(workerData);db.exec('PRAGMA busy_timeout=5000');parentPort.postMessage({ready:true});
      parentPort.on('message',({id,kind,sql,values})=>{try { let result;
        if(kind==='exec') {db.exec(sql);result=null;} else if(kind==='run') result=Number(db.prepare(sql).run(...values).changes);
        else result=db.prepare(sql).all(...values);parentPort.postMessage({id,result});
      } catch(e){parentPort.postMessage({id,error:String(e)});} });`;
    holder=new Worker(workerCode,{eval:true,workerData:f.path});client=new Worker(workerCode,{eval:true,workerData:f.path});
    await Promise.all([once(holder,'message'),once(client,'message')]);
    function rpc(worker:Worker){let next=0;const pending=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void}>();
      worker.on('message',(msg)=>{const p=pending.get(msg.id);if(!p)return;pending.delete(msg.id);msg.error?p.reject(new Error(msg.error)):p.resolve(msg.result);});
      return (kind:string,sql:string,values:(string|number|null)[]=[])=>new Promise<any>((resolve,reject)=>{const id=++next;pending.set(id,{resolve,reject});worker.postMessage({id,kind,sql,values});});}
    const held=rpc(holder), remote=rpc(client); await held('exec','BEGIN IMMEDIATE');await remote('exec','BEGIN');
    let attempted!:()=>void;const began=new Promise<void>(resolve=>{attempted=resolve;}); let first=true;
    const tx={async execute(sql:string,...values:(string|number|null)[]){if(first){first=false;attempted();}return remote('run',sql,values);},async query<T>(sql:string,...values:(string|number|null)[]){return remote('query',sql,values) as Promise<T[]>;}};
    const pending=operation==='fence'?sealPrestartFailure(tx,sealInput):withLiveReceiptLease(tx,'run-a','lease',async()=>{},async()=>{const n=await tx.execute("UPDATE AgentModelRegistrationReceipt SET status='reserved' WHERE receiptId='receipt' AND status='issued'");assert.equal(n,1);});
    await began;assert.ok(Date.now()<deadline,'write attempt must start before lease expiry');
    if(expires)await new Promise(resolve=>setTimeout(resolve,Math.max(0,deadline-Date.now()+100)));
    await held('exec','COMMIT');
    if(expires){await assert.rejects(pending,/prestart_run_not_authorized|receipt_lease_invalid/);await remote('exec','ROLLBACK');}
    else {await pending;await remote('exec','COMMIT');}
    const fences=await f.a.$queryRawUnsafe<Array<{n:bigint}>>("SELECT COUNT(*) AS n FROM RuntimePrestartFailureFence");
    const receipts=await f.a.$queryRawUnsafe<Array<{status:string}>>("SELECT status FROM AgentModelRegistrationReceipt WHERE receiptId='receipt'");
    assert.equal(Number(fences[0].n),operation==='fence'&&!expires?1:0);
    assert.equal(receipts[0].status,!expires?(operation==='fence'?'revoked':'reserved'):'issued');
    const funds=await f.a.$queryRawUnsafe<Array<{frozenFen:bigint}>>("SELECT frozenFen FROM TestFrozenFunds");assert.equal(Number(funds[0].frozenFen),500);
  } finally {if(client)await client.terminate();if(holder)await holder.terminate();await f.close();}
});

for (const expiresAt of ['gate','after-action'] as const) test(`receipt transaction rolls back when lease expires at ${expiresAt}`,async()=>{
 const f=await fixture();let now=100;
 try {
  await f.a.$executeRawUnsafe("UPDATE AgentRun SET workerLeaseUntil=200 WHERE id='run-a'");
  await assert.rejects(prismaGrantDatabase(f.a).transaction(tx=>withLiveReceiptLease(tx,'run-a','lease',
   async()=>{if(expiresAt==='gate')now=201;},
   async()=>{const count=await tx.execute("UPDATE AgentModelRegistrationReceipt SET status='reserved' WHERE receiptId='receipt'");assert.equal(count,1);if(expiresAt==='after-action')now=201;},
   ()=>now)),/receipt_lease_invalid/);
  const rows=await f.b.$queryRawUnsafe<Array<{status:string}>>("SELECT status FROM AgentModelRegistrationReceipt WHERE receiptId='receipt'");assert.equal(rows[0].status,'issued');
 } finally {await f.close();}
});

for(const finalTime of [NaN,Infinity,-1,200,50])test(`receipt rollback on invalid final clock ${String(finalTime)}`,async()=>{
 const f=await fixture();let now=100;
 try{
  await f.a.$executeRawUnsafe("UPDATE AgentRun SET workerLeaseUntil=200 WHERE id='run-a'");
  await assert.rejects(prismaGrantDatabase(f.a).transaction(tx=>withLiveReceiptLease(tx,'run-a','lease',async()=>{},async()=>{await tx.execute("UPDATE AgentModelRegistrationReceipt SET status='reserved' WHERE receiptId='receipt'");now=finalTime;},()=>now)),/receipt_lease_invalid/);
  const rows=await f.b.$queryRawUnsafe<Array<{status:string}>>("SELECT status FROM AgentModelRegistrationReceipt WHERE receiptId='receipt'");assert.equal(rows[0].status,'issued');
 }finally{await f.close();}
});
