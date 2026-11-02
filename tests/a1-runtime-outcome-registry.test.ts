import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GrantSql } from "../src/lib/agent/runtime/a1-execution-grant-store";
import { RUNTIME_OUTCOME_KEY_DDL as DDL,RUNTIME_OUTCOME_KEY_TRIGGERS as TRIGGERS,assertRuntimeOutcomeRegistrySchemaReady as ready,readRuntimeOutcomeRegistry as read,runtimeOutcomeSpkiSha256 as fingerprint } from "../src/lib/agent/runtime/a1-runtime-outcome-registry";
import { executionOutcomeSigningInput,verifyExecutionOutcomeReceipt,authenticatedExecutionOutcome } from "../src/lib/agent/runtime/a1-execution-outcome-receipt";
const {DatabaseSync}=createRequire(import.meta.url)("node:sqlite");
const pair=generateKeyPairSync("ed25519"),pem=pair.publicKey.export({format:"pem",type:"spki"}).toString();
const pin={kid:"key1",deploymentId:"deployment",signerId:"signer",outcomeKeyFingerprint:fingerprint(pem)};
function fixture(){
 const dir=mkdtempSync(join(tmpdir(),"outcome-registry-")),path=join(dir,"owned.sqlite"),db=new DatabaseSync(path),other=new DatabaseSync(path);
 db.exec("PRAGMA journal_mode=WAL;"+DDL+";"+TRIGGERS.join(";"));
 const tx:GrantSql={execute:async(s,...v)=>Number(db.prepare(s).run(...v).changes),query:async<T>(s:string,...v:(string|number|null)[])=>db.prepare(s).all(...v) as T[]};
 const insert=(kid="key1",key=pem,fp=fingerprint(key),rowid?:number)=>db.prepare("INSERT INTO A1RuntimeOutcomeKey(rowid,kid,deploymentId,signerId,publicKeyPem,spkiSha256,status,notBeforeMs,notAfterMs) VALUES(?,?,?,?,?,?,'active',10,1000)").run(rowid??null,kid,"deployment","signer",key,fp);
 return {db,other,tx,insert,close(){db.close();other.close();rmSync(dir,{recursive:true});}};
}
test("exact migration and schema, empty registry fail closed",async()=>{const f=fixture();try{
 await ready(f.tx);await assert.rejects(read(f.tx,{principal:pin,purpose:"new_dispatch",nowMs:100}));
 const migration=readFileSync(new URL("../prisma/sql/20261103_a1_runtime_outcome_registry.sql",import.meta.url),"utf8").replace(/\r\n/g,"\n");assert.ok(migration.includes(DDL+";"));for(const t of TRIGGERS)assert.ok(migration.includes(t+";"));
 f.db.exec("CREATE UNIQUE INDEX alias ON A1RuntimeOutcomeKey(signerId)");await assert.rejects(ready(f.tx));
 f.db.exec("DROP INDEX alias; DROP TRIGGER A1RuntimeOutcomeKey_no_delete");await assert.rejects(ready(f.tx));
}finally{f.close();}});
test("strict Ed25519 canonical public SPKI only",()=>{
 for(const alg of ["rsa","ec"] as const){const p=alg==="rsa"?generateKeyPairSync("rsa",{modulusLength:1024}):generateKeyPairSync("ec",{namedCurve:"prime256v1"});assert.throws(()=>fingerprint(p.publicKey.export({format:"pem",type:"spki"}).toString()));}
 assert.throws(()=>fingerprint(pair.privateKey.export({format:"pem",type:"pkcs8"}).toString()));
 assert.throws(()=>fingerprint(pem+pem));assert.throws(()=>fingerprint(pem.replace("MCow","M Cow")));
 const der=Buffer.concat([pair.publicKey.export({format:"der",type:"spki"}),Buffer.from([0])]);assert.throws(()=>fingerprint(`-----BEGIN PUBLIC KEY-----\n${der.toString("base64")}\n-----END PUBLIC KEY-----\n`));
});
test("pins, windows and DB fingerprint are validated independently",async()=>{const f=fixture();try{
 f.insert();for(const nowMs of [0,9,1000,Number.NaN,1.5,-0])await assert.rejects(read(f.tx,{principal:pin,purpose:"new_dispatch",nowMs}));
 for(const field of ["kid","deploymentId","signerId","outcomeKeyFingerprint"])await assert.rejects(read(f.tx,{principal:{...pin,[field]:"b".repeat(64)},purpose:"model_admission",nowMs:100}));
 assert.equal((await read(f.tx,{principal:pin,purpose:"new_dispatch",nowMs:10})).size,1);
 const p=generateKeyPairSync("ed25519").publicKey.export({format:"pem",type:"spki"}).toString();f.insert("bad",p,"c".repeat(64));await assert.rejects(read(f.tx,{principal:{...pin,kid:"bad",outcomeKeyFingerprint:"c".repeat(64)},purpose:"new_dispatch",nowMs:100}));
}finally{f.close();}});
test("immutable pins/window/rowid; replace collision guards work even recursive_triggers OFF",()=>{const f=fixture();try{
 f.insert();f.db.exec("PRAGMA recursive_triggers=OFF");
 for(const update of ["kid='other'","deploymentId='other'","signerId='other'","publicKeyPem='other'","spkiSha256='"+"b".repeat(64)+"'","notBeforeMs=0","notAfterMs=2000","rowid=22"]){assert.throws(()=>f.db.exec("UPDATE A1RuntimeOutcomeKey SET "+update));}
 assert.throws(()=>f.db.exec("DELETE FROM A1RuntimeOutcomeKey"));
 for(const collision of ["kid","spkiSha256","rowid"]){const key=generateKeyPairSync("ed25519").publicKey.export({type:"spki",format:"pem"}).toString();assert.throws(()=>f.db.prepare("INSERT OR REPLACE INTO A1RuntimeOutcomeKey(rowid,kid,deploymentId,signerId,publicKeyPem,spkiSha256,status,notBeforeMs,notAfterMs) VALUES(?,?,'deployment','signer',?,?,'active',10,1000)").run(collision==="rowid"?1:2,collision==="kid"?"key1":"new",key,collision==="spkiSha256"?pin.outcomeKeyFingerprint:fingerprint(key)));}
 f.db.exec("UPDATE A1RuntimeOutcomeKey SET status='retired'");assert.throws(()=>f.db.exec("UPDATE A1RuntimeOutcomeKey SET status='active'"));f.db.exec("UPDATE A1RuntimeOutcomeKey SET status='revoked'");assert.throws(()=>f.db.exec("UPDATE A1RuntimeOutcomeKey SET status='disabled'"));assert.throws(()=>f.insert("revival"));
}finally{f.close();}});
test("retired is observation-only, including late signed proof inside immutable window",async()=>{const f=fixture();try{
 f.insert();f.db.exec("UPDATE A1RuntimeOutcomeKey SET status='retired'");
 for(const purpose of ["new_dispatch","model_admission"] as const)await assert.rejects(read(f.tx,{principal:pin,purpose,nowMs:500}));
 await assert.rejects(read(f.tx,{principal:pin,dispatch:{...pin,kid:"other"},purpose:"observe_dispatch",nowMs:500}));
 const keys=await read(f.tx,{principal:pin,dispatch:pin,purpose:"observe_dispatch",nowMs:500});assert.equal((keys as unknown as {set?:unknown}).set,undefined);
 const hash="a".repeat(64),payload={schemaVersion:1,alg:"Ed25519",...pin,runId:"run",revisionId:"revision",revision:1,userId:"user",projectId:"project",approvedContentDigest:hash,requestDigest:hash,dispatchId:"dispatch",executionId:"execution",instance:"instance",startNonce:"nonce",epoch:1,terminalStatus:"completed",cleanupSourceDigest:hash,meteringDigest:hash,seq:1,issuedAtMs:499};
 delete (payload as Partial<typeof pin>).outcomeKeyFingerprint;
 const token=(issuedAtMs:number)=>{const input=executionOutcomeSigningInput({...payload,issuedAtMs});return `${input}.${sign(null,input,pair.privateKey).toString("base64url")}`;};
 assert.equal(authenticatedExecutionOutcome(verifyExecutionOutcomeReceipt(token(499),keys,500)).keyFingerprint,pin.outcomeKeyFingerprint);
 for(const t of [9,501,1000])assert.throws(()=>verifyExecutionOutcomeReceipt(token(t),keys,500));
 await assert.rejects(read(f.tx,{principal:pin,dispatch:pin,purpose:"observe_dispatch",nowMs:1000}));
}finally{f.close();}});
test("two connections: writer lookup serializes revocation, next transaction reads newest status",async()=>{const f=fixture();try{
 f.insert();f.db.exec("BEGIN IMMEDIATE");await read(f.tx,{principal:pin,purpose:"new_dispatch",nowMs:100});
 assert.throws(()=>f.other.exec("BEGIN IMMEDIATE"),/locked/);f.db.exec("COMMIT");
 f.other.exec("BEGIN IMMEDIATE;UPDATE A1RuntimeOutcomeKey SET status='revoked';COMMIT");
 f.db.exec("BEGIN IMMEDIATE");await assert.rejects(read(f.tx,{principal:pin,dispatch:pin,purpose:"observe_dispatch",nowMs:100}));f.db.exec("COMMIT");
}finally{f.close();}});
test("altered DDL, disabled terminal, and conflict update fail closed",async()=>{
 const f=fixture();try{
  f.insert();f.db.exec("UPDATE A1RuntimeOutcomeKey SET status='disabled'");
  for(const status of ["active","retired","revoked"])assert.throws(()=>f.db.exec(`UPDATE A1RuntimeOutcomeKey SET status='${status}'`));
  await assert.rejects(read(f.tx,{principal:pin,dispatch:pin,purpose:"observe_dispatch",nowMs:100}));
  assert.throws(()=>f.db.prepare("INSERT INTO A1RuntimeOutcomeKey SELECT * FROM A1RuntimeOutcomeKey WHERE true ON CONFLICT(kid) DO UPDATE SET status='active'").run());
  f.db.exec("ALTER TABLE A1RuntimeOutcomeKey ADD COLUMN alias TEXT");await assert.rejects(ready(f.tx));
 }finally{f.close();}
});
test("TEMP table cannot shadow main registry revocation or schema indexes",async()=>{
 const f=fixture();try{
  f.insert();f.db.exec("UPDATE main.A1RuntimeOutcomeKey SET status='revoked'");
  f.db.exec("CREATE TEMP TABLE A1RuntimeOutcomeKey AS SELECT * FROM main.A1RuntimeOutcomeKey; UPDATE temp.A1RuntimeOutcomeKey SET status='active'");
  assert.equal(f.db.prepare("SELECT status FROM A1RuntimeOutcomeKey").get().status,"active");
  assert.equal(f.db.prepare("SELECT status FROM main.A1RuntimeOutcomeKey").get().status,"revoked");
  // Readiness must inspect main indexes, not the constraint-free TEMP shadow.
  await ready(f.tx);
  for(const purpose of ["new_dispatch","model_admission"] as const)await assert.rejects(read(f.tx,{principal:pin,purpose,nowMs:100}));
  await assert.rejects(read(f.tx,{principal:pin,dispatch:pin,purpose:"observe_dispatch",nowMs:100}));
 }finally{f.close();}
});
