import { CLOSING_SEAL_DDL,CLOSING_SEAL_TRIGGERS } from "../src/lib/agent/runtime/a1-closing-seal-schema";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EXECUTION_OUTCOME_PROTOCOL, executionOutcomePayloadJson, executionOutcomeSigningInput,
  verifyExecutionOutcomeReceipt, authenticatedExecutionOutcome, type ExecutionOutcomePayload,
  type ExecutionOutcomePublicKey, type VerifiedExecutionOutcome } from "../src/lib/agent/runtime/a1-execution-outcome-receipt";
import { ExecutionOutcomeStore, OUTCOME_DISPATCH_DDL, OUTCOME_RECEIPT_DDL, OUTCOME_TRIGGERS } from "../src/lib/agent/runtime/runtime-execution-outcome-store";
import { EXECUTION_GRANT_SQLITE_DDL } from "../src/lib/agent/runtime/a1-execution-grant-schema";
import { approvedContentJson, approvedContentDigest } from "../src/lib/agent/runtime/a1-approved-content";
import type { GrantDatabase, GrantSql } from "../src/lib/agent/runtime/a1-execution-grant-store";

type SqlValue = string | number | bigint | null | Uint8Array;
interface SqliteDatabase {
  exec(sql: string): void; close(): void;
  prepare(sql: string): {run(...values: SqlValue[]): {changes: number | bigint}; all(...values: SqlValue[]): Record<string, SqlValue>[]; get(...values: SqlValue[]): Record<string, SqlValue> | undefined};
}
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {DatabaseSync:new(path:string)=>SqliteDatabase};
const key = generateKeyPairSync("ed25519");
const publicKey = key.publicKey.export({type:"spki",format:"pem"}).toString();
const fingerprint = createHash("sha256").update(key.publicKey.export({type:"spki",format:"der"})).digest("hex");
const config: ExecutionOutcomePublicKey = {pem:publicKey,deploymentId:"isolated-test-deployment",signerId:"synthetic-executor",status:"active",notBeforeMs:1,notAfterMs:100000};
const keys = () => new Map([["synthetic-key-1",{...config}]]);
const hash = "a".repeat(64);
const manifest = {schema:1,runId:"run-1",revisionId:"revision-1",revision:1,userId:"user-1",projectId:"project-1",
  inputHash:hash,planDigest:hash,budgetDigest:hash,modelPolicyDigest:hash,executionPolicyDigest:hash,imageDigest:`sha256:${hash}`,inputs:[],outputs:[]};
const payload: ExecutionOutcomePayload = {schemaVersion:1,alg:"Ed25519",deploymentId:config.deploymentId,signerId:config.signerId,kid:"synthetic-key-1",
  runId:"run-1",revisionId:"revision-1",revision:1,userId:"user-1",projectId:"project-1",approvedContentDigest:approvedContentDigest(manifest),
  requestDigest:hash,dispatchId:"dispatch-1",executionId:"execution-1",instance:"instance-1",startNonce:"nonce-1",epoch:1,
  terminalStatus:"completed",cleanupSourceDigest:hash,meteringDigest:hash,seq:1,issuedAtMs:100};
function token(p: unknown = payload) {const input=executionOutcomeSigningInput(p);return `${input.toString("ascii")}.${sign(null,input,key.privateKey).toString("base64url")}`;}
function signedRaw(raw:string, domain=EXECUTION_OUTCOME_PROTOCOL) {const input=Buffer.from(`${domain}.${Buffer.from(raw).toString("base64url")}`,"ascii");return `${input.toString()}.${sign(null,input,key.privateKey).toString("base64url")}`;}
function checked(p:ExecutionOutcomePayload=payload) {return verifyExecutionOutcomeReceipt(token(p),keys(),1000);}
function adapter(db:SqliteDatabase):GrantDatabase {
 const tx:GrantSql={execute:async(sql,...args)=>Number(db.prepare(sql).run(...args).changes),query:async<T>(sql:string,...args:(string|number|null)[])=>db.prepare(sql).all(...args) as T[]};
 return {transaction:async fn=>{for(let i=0;;i++){try{db.exec("BEGIN IMMEDIATE");break;}catch(e){if(i>=50||!String(e).includes("database is locked"))throw e;await new Promise(r=>setTimeout(r,1));}}
 try{const result=await fn(tx);db.exec("COMMIT");return result;}catch(e){db.exec("ROLLBACK");throw e;}}};
}
function fixture(options:{binding?:boolean; bindingOverride?:Partial<ExecutionOutcomePayload>; keyFingerprint?:string}={}) {
 const dir=mkdtempSync(join(tmpdir(),"bioagent-outcome-")), path=join(dir,"owned.sqlite");
 const db=new DatabaseSync(path);
 db.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT);
 CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,revision INTEGER);
 INSERT INTO AgentRun VALUES('run-1','user-1','project-1');
 INSERT INTO AgentPlanRevision VALUES('revision-1','run-1',1);`);
 db.exec(EXECUTION_GRANT_SQLITE_DDL); db.exec(CLOSING_SEAL_DDL); for(const sql of CLOSING_SEAL_TRIGGERS) db.exec(sql);db.exec(OUTCOME_DISPATCH_DDL);db.exec(OUTCOME_RECEIPT_DDL);for(const ddl of OUTCOME_TRIGGERS)db.exec(ddl);
 // Explicit synthetic grant/dispatch authority in an empty owned DB. No production writer is implemented or exercised.
 db.prepare(`INSERT INTO AgentExecutionGrant(runId,revisionId,userId,projectId,approvedContentDigest,manifestJson,dispatchId,nodeLeaseHash,state,executionId,instance,startNonce,epoch,leaseUntil)
 VALUES(?,?,?,?,?,?,?,'synthetic-node-lease','claimed',?,?,?,?,500)`).run(payload.runId,payload.revisionId,payload.userId,payload.projectId,payload.approvedContentDigest,approvedContentJson(manifest),payload.dispatchId,payload.executionId,payload.instance,payload.startNonce,payload.epoch);
 const bound={...payload,...options.bindingOverride};
 if(options.binding!==false)db.prepare(`INSERT INTO RuntimeExecutionOutcomeDispatchBinding VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
 bound.runId,bound.revisionId,bound.dispatchId,bound.revision,bound.userId,bound.projectId,bound.approvedContentDigest,bound.requestDigest,
 bound.deploymentId,bound.signerId,bound.kid,options.keyFingerprint??fingerprint,bound.executionId,bound.instance,bound.startNonce,bound.epoch);
 const registry=keys(), second=new DatabaseSync(path);
 const store=new ExecutionOutcomeStore(adapter(db),registry,()=>1000), other=new ExecutionOutcomeStore(adapter(second),registry,()=>1000);
 return {db,store,other,registry,close:()=>{second.close();db.close();rmSync(dir,{recursive:true});}};
}

test("real Ed25519 signature authenticates exact raw payload without trusting cleanup or metering",()=>{
 const receipt=token(), verified=verifyExecutionOutcomeReceipt(receipt,keys(),1000), record=authenticatedExecutionOutcome(verified);
 assert.equal(record.token,receipt);assert.equal(record.payloadJson,executionOutcomePayloadJson(payload));assert.equal(record.keyFingerprint,fingerprint);
 assert.equal(record.verification,"signature_authenticated_v1");assert.equal(record.verifiedAtMs,1000);
 assert.deepEqual(record.payload,payload);assert.ok(Object.isFrozen(record));assert.ok(Object.isFrozen(record.payload));
 assert.equal("cleanupVerified" in record,false);assert.equal("actualFen" in record,false);
 assert.throws(()=>authenticatedExecutionOutcome({...verified} as VerifiedExecutionOutcome),/verification_required/);
});

test("canonical signing bytes fix field order and reject fields, accessors and unsafe integers",()=>{
 const json=executionOutcomePayloadJson(payload);
 assert.equal(json,`{"schemaVersion":1,"alg":"Ed25519","deploymentId":"isolated-test-deployment","signerId":"synthetic-executor","kid":"synthetic-key-1","runId":"run-1","revisionId":"revision-1","revision":1,"userId":"user-1","projectId":"project-1","approvedContentDigest":"${payload.approvedContentDigest}","requestDigest":"${hash}","dispatchId":"dispatch-1","executionId":"execution-1","instance":"instance-1","startNonce":"nonce-1","epoch":1,"terminalStatus":"completed","cleanupSourceDigest":"${hash}","meteringDigest":"${hash}","seq":1,"issuedAtMs":100}`);
 assert.equal(executionOutcomeSigningInput(payload).toString(),`${EXECUTION_OUTCOME_PROTOCOL}.${Buffer.from(json).toString("base64url")}`);
 assert.equal(executionOutcomePayloadJson(Object.fromEntries(Object.entries(payload).reverse())),json);
 for(const field of ["revision","epoch","seq","issuedAtMs"]){for(const value of [NaN,Infinity,1.5,Number.MAX_SAFE_INTEGER+1,-1,-0,"1",1n,null])assert.throws(()=>executionOutcomePayloadJson({...payload,[field]:value}),/payload_invalid/);}
 for(const value of [{...payload,extra:true},{...payload,schemaVersion:2},{...payload,alg:"ES256"},{...payload,cleanupSourceDigest:null},{...payload,terminalStatus:"unknown"},{...payload,startNonce:"\u0000nonce"},{...payload,kid:"é"}])assert.throws(()=>executionOutcomePayloadJson(value),/payload_invalid/);
 const accessor={...payload};Object.defineProperty(accessor,"seq",{get(){throw Error("getter must not execute");},enumerable:true});assert.throws(()=>executionOutcomePayloadJson(accessor),/payload_invalid/);
 const symbol={...payload,[Symbol("extra")]:1};assert.throws(()=>executionOutcomePayloadJson(symbol),/payload_invalid/);
});

test("even correctly signed noncanonical JSON, duplicate keys and wrong protocol are rejected",()=>{
 const json=executionOutcomePayloadJson(payload);
 for(const raw of [" "+json,JSON.stringify(Object.fromEntries(Object.entries(payload).reverse())),json.replace('"seq":1','"seq":1.0'),json.replace('"seq":1','"seq":1,"seq":1'),json.replace('"run-1"','"run\\u002d1"')])assert.throws(()=>verifyExecutionOutcomeReceipt(signedRaw(raw),keys(),1000),/noncanonical_payload/);
 assert.throws(()=>verifyExecutionOutcomeReceipt(signedRaw(json,"bga1k1"),keys(),1000),/format_invalid/);
 for(const malformed of [token()+"=",token().replace(".ey",".ey="),"x".repeat(16385),token().split(".").slice(0,2).join(".")+".AA"])
 assert.throws(()=>verifyExecutionOutcomeReceipt(malformed,keys(),1000),/format_invalid/);
});

test("wrong signature or algorithm, unknown key, revoked key, key scope and validity windows fail closed",()=>{
 const parts=token().split(".");parts[2]=Buffer.alloc(64).toString("base64url");assert.throws(()=>verifyExecutionOutcomeReceipt(parts.join("."),keys(),1000),/signature_invalid/);
 assert.throws(()=>verifyExecutionOutcomeReceipt(token(),new Map(),1000),/key_unknown/);
 for(const status of ["revoked","disabled"] as const){const registry=keys();registry.set(payload.kid,{...config,status});assert.throws(()=>verifyExecutionOutcomeReceipt(token(),registry,1000),/key_inactive/);}
 for(const change of [{deploymentId:"other"},{signerId:"other"}]){const registry=keys();registry.set(payload.kid,{...config,...change});assert.throws(()=>verifyExecutionOutcomeReceipt(token(),registry,1000),/key_binding_mismatch/);}
 for(const change of [{notBeforeMs:101},{notAfterMs:1000},{notBeforeMs:NaN},{notAfterMs:0}]){const registry=keys();registry.set(payload.kid,{...config,...change});assert.throws(()=>verifyExecutionOutcomeReceipt(token(),registry,1000),/key_window_invalid/);}
 assert.throws(()=>verifyExecutionOutcomeReceipt(token({...payload,issuedAtMs:1001}),keys(),1000),/key_window_invalid/);
 const ec=generateKeyPairSync("ec",{namedCurve:"prime256v1"});const registry=keys();registry.set(payload.kid,{...config,pem:ec.publicKey.export({type:"spki",format:"pem"}).toString()});assert.throws(()=>verifyExecutionOutcomeReceipt(token(),registry,1000),/signature_invalid/);
 const retired=keys();retired.set(payload.kid,{...config,status:"retired"});assert.doesNotThrow(()=>verifyExecutionOutcomeReceipt(token(),retired,1000));
});

test("store appends raw authenticated claim once across two SQLite connections; historical identical replay is idempotent",async()=>{
 const f=fixture();try{
 const results=await Promise.all([f.store.append(checked()),f.other.append(checked())]);assert.equal(results.filter(x=>x.inserted).length,1);
 assert.equal((await f.store.append(checked({...payload,seq:3,issuedAtMs:101}))).inserted,true);
 assert.equal((await f.store.append(checked())).inserted,false);
 const rows=f.db.prepare("SELECT * FROM RuntimeExecutionOutcomeReceipt ORDER BY seq").all();assert.equal(rows.length,2);assert.equal(rows[0].rawToken,token());assert.equal(rows[0].payloadJson,executionOutcomePayloadJson(payload));assert.equal(rows[0].keyFingerprint,fingerprint);
 assert.equal(f.db.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"claimed");
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='RuntimeBillingCloseEvidence'").get()!.n,0);
 }finally{f.close();}
});

test("same-sequence conflict, unseen older sequence and later terminal contradiction never overwrite evidence",async()=>{
 const f=fixture();try{
 await f.store.append(checked({...payload,seq:2}));
 await assert.rejects(f.store.append(checked({...payload,seq:2,meteringDigest:"b".repeat(64)})),/sequence_conflict/);
 await assert.rejects(f.store.append(checked()),/sequence_stale/);
 await assert.rejects(f.store.append(checked({...payload,seq:3,terminalStatus:"failed"})),/terminal_conflict/);
 await assert.rejects(f.store.append(checked({...payload,seq:3,issuedAtMs:99})),/terminal_conflict/);
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM RuntimeExecutionOutcomeReceipt").get()!.n,1);
 }finally{f.close();}
});

test("missing durable dispatch authority and fabricated verification capability cannot insert",async()=>{
 const f=fixture({binding:false});try{
 await assert.rejects(f.store.append({} as VerifiedExecutionOutcome),/verification_required/);
 await assert.rejects(f.store.append(checked()),/dispatch_binding_missing/);
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM RuntimeExecutionOutcomeReceipt").get()!.n,0);
 }finally{f.close();}
});

test("receipt must match DB grant owner, revision, holder, epoch, digest and dispatch",async()=>{
 for(const change of [{userId:"another"},{projectId:"another"},{revision:2},{revisionId:"another"},{executionId:"another"},{instance:"another"},{startNonce:"another"},{epoch:2},{approvedContentDigest:"b".repeat(64)},{dispatchId:"another"}]){
 const f=fixture();try{await assert.rejects(f.store.append(checked({...payload,...change})),/grant_(binding_mismatch|missing)/);assert.equal(f.db.prepare("SELECT count(*) AS n FROM RuntimeExecutionOutcomeReceipt").get()!.n,0);}finally{f.close();}}
});

test("grant manifest content is hashed and identity checked, not trusted as a matching digest label",async()=>{
 const f=fixture();try{
 f.db.prepare("UPDATE AgentExecutionGrant SET manifestJson=?").run(approvedContentJson({...manifest,outputs:["changed"]}));
 await assert.rejects(f.store.append(checked()),/manifest_binding_mismatch/);
 }finally{f.close();}
});

test("request, deployment, signer, key and full holder must match immutable dispatch authority",async()=>{
 for(const change of [{requestDigest:"b".repeat(64)},{deploymentId:"another"},{signerId:"another"},{kid:"other-key"}]){
 const f=fixture();try{
 const altered={...payload,...change};const registry=new Map([[altered.kid,{...config,deploymentId:altered.deploymentId,signerId:altered.signerId}]]);
 const store=new ExecutionOutcomeStore(adapter(f.db),registry,()=>1000);
 await assert.rejects(store.append(verifyExecutionOutcomeReceipt(token(altered),registry,1000)),/dispatch_binding_mismatch/);
 }finally{f.close();}}
});

test("verified capability cannot outlive revocation, expiry, or key-id replacement before persistence",async()=>{
 const verified=checked();
 for(const change of [{status:"revoked" as const},{notAfterMs:1000},{pem:generateKeyPairSync("ed25519").publicKey.export({type:"spki",format:"pem"}).toString()}]){
 const f=fixture();try{f.registry.set(payload.kid,{...config,...change});await assert.rejects(f.store.append(verified),/key_inactive|key_window_invalid|signature_invalid/);assert.equal(f.db.prepare("SELECT count(*) AS n FROM RuntimeExecutionOutcomeReceipt").get()!.n,0);}finally{f.close();}}
});

test("DB triggers prohibit UPDATE, DELETE, REPLACE and duplicate INSERT even with recursive triggers disabled",async()=>{
 const f=fixture();try{
 await f.store.append(checked());f.db.exec("PRAGMA recursive_triggers=OFF");
 for(const table of ["RuntimeExecutionOutcomeDispatchBinding","RuntimeExecutionOutcomeReceipt"]){
 assert.throws(()=>f.db.exec(`UPDATE ${table} SET runId=runId`),/outcome_immutable/);
 assert.throws(()=>f.db.exec(`DELETE FROM ${table}`),/outcome_no_delete/);
 assert.throws(()=>f.db.exec(`INSERT OR REPLACE INTO ${table} SELECT * FROM ${table}`),/outcome_no_replace/);
 assert.throws(()=>f.db.exec(`INSERT OR IGNORE INTO ${table} SELECT * FROM ${table}`),/outcome_no_replace/);
 }
 }finally{f.close();}
});

test("missing guard trigger or noncanonical schema prevents persistence",async()=>{
 const f=fixture();try{f.db.exec("DROP TRIGGER RuntimeExecutionOutcomeReceipt_no_delete");await assert.rejects(f.store.append(checked()),/schema_not_ready/);assert.equal(f.db.prepare("SELECT count(*) AS n FROM RuntimeExecutionOutcomeReceipt").get()!.n,0);}finally{f.close();}
});

test("issued or terminal grants cannot become authenticated started outcomes",async()=>{
 for(const state of ["issued","terminal"]){const f=fixture();try{
 if(state==="issued")f.db.exec("UPDATE AgentExecutionGrant SET state='issued',executionId=NULL,instance=NULL,startNonce=NULL,epoch=NULL,leaseUntil=NULL");else f.db.exec("UPDATE AgentExecutionGrant SET state='terminal'");
 await assert.rejects(f.store.append(checked()),/grant_not_started/);
 }finally{f.close();}}
});

test("explicit migration installs the exact canonical schema and append-only triggers",async()=>{
 const f=fixture({binding:false});try{
 for(const table of ["RuntimeExecutionOutcomeReceipt","RuntimeExecutionOutcomeDispatchBinding"])f.db.exec(`DROP TABLE ${table}`);
 f.db.exec(readFileSync(resolve("prisma/sql/20261102_runtime_execution_outcome.sql"),"utf8"));
 await assert.rejects(f.store.append(checked()),/dispatch_binding_missing/);
 }finally{f.close();}
});


test("separate durable dispatch authority pins owner, revision and every holder field independently of the grant",async()=>{
 for(const bindingOverride of [{userId:"another"},{projectId:"another"},{revision:2},{executionId:"another"},{instance:"another"},{startNonce:"another"},{epoch:2}]){
 const f=fixture({bindingOverride});try{
 await assert.rejects(f.store.append(checked()),/dispatch_binding_mismatch/);
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM RuntimeExecutionOutcomeReceipt").get()!.n,0);
 }finally{f.close();}}
 const f=fixture({keyFingerprint:"b".repeat(64)});try{await assert.rejects(f.store.append(checked()),/key_binding_mismatch/);}finally{f.close();}
});

test("unknown grant accepts an authenticated observation but stays unknown",async()=>{
 const f=fixture();try{
 f.db.exec("UPDATE AgentExecutionGrant SET state='unknown'");
 assert.equal((await f.store.append(checked())).inserted,true);
 assert.equal(f.db.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"unknown");
 f.registry.set(payload.kid,{...config,status:"revoked"});
 await assert.rejects(f.store.append(checked()),/key_inactive/);
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM RuntimeExecutionOutcomeReceipt").get()!.n,1);
 }finally{f.close();}
});

test("constraint-stripped receipt table is rejected even with all named guard triggers present",async()=>{
 const f=fixture();try{
 f.db.exec("DROP TABLE RuntimeExecutionOutcomeReceipt");
 f.db.exec(OUTCOME_RECEIPT_DDL.replace("CHECK(terminalStatus IN ('completed','failed','cancelled'))", ""));
 for(const ddl of OUTCOME_TRIGGERS)f.db.exec(ddl);
 await assert.rejects(f.store.append(checked()),/schema_not_ready/);
 }finally{f.close();}
});


test("terminal grant permits only exact stored replay after complete binding and key revalidation",async()=>{
 const f=fixture();try{
 const original=checked();await f.store.append(original);
 f.db.exec("UPDATE AgentExecutionGrant SET state='terminal',terminalReason='synthetic-reviewed-terminal-consumer'");
 assert.equal((await f.store.append(original)).inserted,false);
 await assert.rejects(f.store.append(checked({...payload,meteringDigest:"b".repeat(64)})),/sequence_conflict/);
 await assert.rejects(f.store.append(checked({...payload,seq:2})),/grant_not_started/);
 f.registry.set(payload.kid,{...config,status:"revoked"});
 await assert.rejects(f.store.append(original),/key_inactive/);
 f.registry.set(payload.kid,{...config});
 f.db.exec("UPDATE AgentExecutionGrant SET startNonce='different-holder'");
 await assert.rejects(f.store.append(original),/grant_binding_mismatch/);
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM RuntimeExecutionOutcomeReceipt").get()!.n,1);
 assert.equal(f.db.prepare("SELECT state FROM AgentExecutionGrant").get()!.state,"terminal");
 }finally{f.close();}
});
