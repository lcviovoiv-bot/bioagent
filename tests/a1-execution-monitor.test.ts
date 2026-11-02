import { CLOSING_SEAL_DDL,CLOSING_SEAL_TRIGGERS } from "../src/lib/agent/runtime/a1-closing-seal-schema";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { OUTCOME_DISPATCH_DDL } from "../src/lib/agent/runtime/runtime-execution-outcome-store";
import { waitForA1Execution, A1ExecutionMonitorUnknown, type A1ExecutionMonitorDependencies } from "../src/lib/agent/runtime/a1-execution-monitor";
import { ExecutionGrantStore, EXECUTION_GRANT_SQLITE_DDL, type GrantSql } from "../src/lib/agent/runtime/a1-execution-grant-store";
import { approvedContentDigest, approvedContentJson, type ApprovedContent } from "../src/lib/agent/runtime/a1-approved-content";

// In-memory real SQLite transactions + real holderStatus. No RPC response mocks
// are used as terminal evidence, and no production database is accessed.
const { DatabaseSync }=createRequire(import.meta.url)("node:sqlite");
const b={runId:"run",revisionId:"revision-id",userId:"user",projectId:"project"};
const holder={executionId:"execution",instance:"instance",startNonce:"nonce",epoch:1};
const sha="a".repeat(64), dispatchId="d".repeat(64), token="node-lease";
const manifest:ApprovedContent={schema:1,...b,revision:7,inputHash:sha,planDigest:sha,budgetDigest:sha,modelPolicyDigest:sha,executionPolicyDigest:sha,imageDigest:"sha256:"+sha,inputs:[],outputs:[]};

function fixture(state:"issued"|"claimed"="issued") {
  const db=new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,approvedPlanRevisionId TEXT,cancelRequestedAt INTEGER,workerLeaseToken TEXT,workerLeaseUntil INTEGER,startedAt INTEGER);
    CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,revision INTEGER,inputHash TEXT,planJson TEXT,budgetJson TEXT,status TEXT,approvedByUserId TEXT,approvedAt INTEGER);
    CREATE TABLE A1GuardianBootstrap(dispatchId TEXT,executionId TEXT,instance TEXT,startNonce TEXT,epoch INTEGER,requestDigest TEXT,guardianGeneration TEXT,storageGeneration TEXT);
    ${EXECUTION_GRANT_SQLITE_DDL};`);
  db.exec(CLOSING_SEAL_DDL);for(const sql of CLOSING_SEAL_TRIGGERS)db.exec(sql);
  db.exec(readFileSync(resolve("prisma/sql/20261030_a1_registration_receipt.sql"), "utf8"));
  db.exec(OUTCOME_DISPATCH_DDL);
  db.exec(readFileSync(resolve("prisma/sql/20261102_runtime_prestart_failure_fence.sql"), "utf8"));
  db.prepare("INSERT INTO AgentRun VALUES(?,?,?,?,?,?,?,?,?)").run(b.runId,b.userId,b.projectId,"running",b.revisionId,null,token,100000,1000);
  db.prepare("INSERT INTO AgentPlanRevision VALUES(?,?,?,?,?,?,?,?,?)").run(b.revisionId,b.runId,7,sha,"{}","{}","approved",b.userId,1);
  const content=approvedContentDigest(manifest);
  db.prepare("INSERT INTO RuntimeExecutionOutcomeDispatchBinding VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(b.runId,b.revisionId,dispatchId,7,b.userId,b.projectId,content,sha,"deployment","signer","key",sha,holder.executionId,holder.instance,holder.startNonce,holder.epoch);
  db.prepare("INSERT INTO AgentExecutionGrant(runId,revisionId,userId,projectId,approvedContentDigest,manifestJson,dispatchId,nodeLeaseHash,state,executionId,instance,startNonce,epoch,leaseUntil) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(b.runId,b.revisionId,b.userId,b.projectId,content,approvedContentJson(manifest),dispatchId,createHash("sha256").update(token).digest("hex"),state,
      ...(state==="claimed"?[holder.executionId,holder.instance,holder.startNonce,holder.epoch,1500]:[null,null,null,null,null]));
  if(state==="claimed") db.prepare("INSERT INTO A1GuardianBootstrap VALUES(?,?,?,?,?,?,?,?)").run(dispatchId,holder.executionId,holder.instance,holder.startNonce,holder.epoch,sha,"b".repeat(64),"c".repeat(64));
  let time=1000,commits=0,sleeps=0;
  let onSleep=()=>{};
  const tx:GrantSql={execute:async(sql,...values)=>Number(db.prepare(sql).run(...values).changes),query:async<T>(sql:string,...values:(string|number|null)[])=>db.prepare(sql).all(...values) as T[]};
  const store=new ExecutionGrantStore({transaction:fn=>fn(tx)},async()=>manifest,()=>time);
  const deps:A1ExecutionMonitorDependencies={
    authority:async fn=>{db.exec("BEGIN IMMEDIATE");try{const result=await fn(tx,store);db.exec("COMMIT");commits++;return result;}catch(error){db.exec("ROLLBACK");throw error;}},
    assertFunded:async()=>{},readPolicy:async()=>({executionPolicyJson:JSON.stringify({policy:{resources:{wall_seconds:2}}}),executionPolicyDigest:sha}),
    now:()=>time,pollMs:100,sleep:async ms=>{time+=ms;sleeps++;onSleep();},
  };
  const request={binding:b,revision:7,nodeLeaseToken:token,envelope:{ticket:"trusted-ticket",dispatchId,holder,requestDigest:sha,approvedContentDigest:content,expiresAt:1300}};
  return {db,deps,request,get commits(){return commits;},get sleeps(){return sleeps;},advance(ms:number){time+=ms;},onSleep(fn:()=>void){onSleep=fn;}};
}

async function unknown(f:ReturnType<typeof fixture>,reason:string) {
  await assert.rejects(waitForA1Execution(f.request,f.deps),(error:unknown)=>error instanceof A1ExecutionMonitorUnknown && error.reason===reason);
  assert.ok(f.commits>0,"quarantine transaction committed before error escaped");
}

test("issued 202 waits until ORIGINAL ticket expiry; never fabricates claimed holder",async()=>{
  const f=fixture();try{await unknown(f,"original_ticket_expired");assert.equal(f.sleeps,3);
    const row=f.db.prepare("SELECT * FROM AgentExecutionGrant").get();assert.equal(row.state,"issued");assert.equal(row.cancelPending,1);assert.equal(row.executionId,null);
    assert.equal(f.db.prepare("SELECT status FROM AgentRun").get().status,"execution_unknown");
  }finally{f.db.close();}
});

test("claimed holderStatus downgrade commits before unknown throw; monitor never renews",async()=>{
  const f=fixture("claimed");try{await unknown(f,"holder_authority_lost");assert.equal(f.sleeps,5);
    assert.equal(f.db.prepare("SELECT state,leaseUntil FROM AgentExecutionGrant").get().state,"unknown");
    assert.equal(f.db.prepare("SELECT leaseUntil FROM AgentExecutionGrant").get().leaseUntil,1500);
  }finally{f.db.close();}
});

test("guardian renewal is observed but durable start + frozen wall cannot extend",async()=>{
  const f=fixture("claimed");f.onSleep(()=>f.db.prepare("UPDATE AgentExecutionGrant SET leaseUntil=100000").run());
  try{await unknown(f,"execution_wall_expired");assert.equal(f.sleeps,20);}finally{f.db.close();}
});

test("cancel after accepted commits unknown without successful result",async()=>{
  const f=fixture("claimed");f.onSleep(()=>f.db.prepare("UPDATE AgentRun SET cancelRequestedAt=1100").run());
  try{await unknown(f,"cancel_pending");assert.equal(f.sleeps,1);}finally{f.db.close();}
});

test("stale Node lease monitor cannot overwrite newer worker status",async()=>{
  const f=fixture("claimed");f.db.prepare("UPDATE AgentRun SET workerLeaseToken='new-owner'").run();
  try{await unknown(f,"node_authority_lost");assert.equal(f.db.prepare("SELECT status FROM AgentRun").get().status,"running");}finally{f.db.close();}
});

test("missing bootstrap rejects claimed grant even when RPC might say completed",async()=>{
  const f=fixture("claimed");f.db.exec("DELETE FROM A1GuardianBootstrap");
  try{await unknown(f,"bootstrap_missing_or_changed");assert.equal(f.sleeps,0);}finally{f.db.close();}
});

test("terminal DB row without independent proof is not success",async()=>{
  const f=fixture("claimed");f.db.exec("UPDATE AgentExecutionGrant SET state='terminal'");
  try{await unknown(f,"terminal_evidence_unavailable");}finally{f.db.close();}
});

test("bootstrap generation cannot change while monitor waits",async()=>{
  const f=fixture("claimed");f.onSleep(()=>f.db.prepare("UPDATE A1GuardianBootstrap SET guardianGeneration=?").run("e".repeat(64)));
  try{await unknown(f,"bootstrap_missing_or_changed");assert.equal(f.sleeps,1);}finally{f.db.close();}
});

test("slow policy read cannot return wait beyond original issued expiry",async()=>{
  const f=fixture();const read=f.deps.readPolicy;f.deps.readPolicy=async(...args)=>{f.advance(300);return read(...args);};
  try{await unknown(f,"original_ticket_expired");assert.equal(f.sleeps,0);}finally{f.db.close();}
});

test("foreign holder cannot have its run state overwritten by stale monitor",async()=>{
  const f=fixture("claimed");f.db.exec("UPDATE AgentExecutionGrant SET executionId='different-holder'");
  try{await unknown(f,"terminal_evidence_unavailable");assert.equal(f.db.prepare("SELECT status FROM AgentRun").get().status,"running");
    assert.equal(f.db.prepare("SELECT state FROM AgentExecutionGrant").get().state,"claimed");
  }finally{f.db.close();}
});
