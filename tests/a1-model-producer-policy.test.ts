import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { GrantSql } from "../src/lib/agent/runtime/a1-execution-grant-store";
import { MODEL_PRODUCER_POLICY_DDL as DDL, MODEL_PRODUCER_POLICY_TRIGGERS as TRIGGERS, MODEL_PRODUCER_CONTRACT_HASH as CONTRACT, MODEL_PRODUCER_JOURNAL_SUPPLEMENT_HASH as JOURNAL, assertModelProducerPolicySchemaReady as ready, readModelProducerPolicy as read } from "../src/lib/agent/runtime/a1-model-producer-policy";
import { RUNTIME_OUTCOME_KEY_DDL, RUNTIME_OUTCOME_KEY_TRIGGERS, runtimeOutcomeSpkiSha256 } from "../src/lib/agent/runtime/a1-runtime-outcome-registry";
const {DatabaseSync}=createRequire(import.meta.url)("node:sqlite");
const pem=generateKeyPairSync("ed25519").publicKey.export({format:"pem",type:"spki"}).toString();
// All values and keys here are synthetic and do not attest a running process.
const pin={dispatchId:"dispatch",principalId:"principal",runId:"run",revisionId:"revision",userId:"user",projectId:"project",guardianGeneration:"1".repeat(64),journalInstanceId:"2".repeat(64),storageGeneration:"3".repeat(64),ledgerSchemaId:"model-ledger-guardian-v1",ledgerInstanceId:"4".repeat(64),kid:"kid",deploymentId:"deployment",signerId:"signer",bindingDigest:"a".repeat(64),registrationDigest:"b".repeat(64),spkiSha256:runtimeOutcomeSpkiSha256(pem),releaseManifestHash:"c".repeat(64),nowMs:100};
function fixture(policy=true){
 const dir=mkdtempSync(join(tmpdir(),"synthetic-policy-")),path=join(dir,"db"),db=new DatabaseSync(path),other=new DatabaseSync(path);
 db.exec("PRAGMA journal_mode=WAL;"+RUNTIME_OUTCOME_KEY_DDL+";"+RUNTIME_OUTCOME_KEY_TRIGGERS.join(";")+";CREATE TABLE A1RuntimePrincipal(id TEXT,status TEXT,kid TEXT,deploymentId TEXT,signerId TEXT,outcomeKeyFingerprint TEXT);CREATE TABLE AgentExecutionGrant(dispatchId TEXT,runId TEXT,revisionId TEXT,userId TEXT,projectId TEXT);CREATE TABLE A1ModelRegistration(dispatchId TEXT,runId TEXT,revisionId TEXT,bindingDigest TEXT,registrationDigest TEXT,ledgerInstanceId TEXT,deploymentId TEXT);CREATE TABLE Wallet(amount INTEGER);INSERT INTO Wallet VALUES(42);");
 if(policy) db.exec(DDL+";"+TRIGGERS.join(";"));
 db.prepare("INSERT INTO A1RuntimePrincipal VALUES(?,?,?,?,?,?)").run(pin.principalId,"active",pin.kid,pin.deploymentId,pin.signerId,pin.spkiSha256);
 db.prepare("INSERT INTO AgentExecutionGrant VALUES(?,?,?,?,?)").run(pin.dispatchId,pin.runId,pin.revisionId,pin.userId,pin.projectId);
 db.prepare("INSERT INTO A1ModelRegistration VALUES(?,?,?,?,?,?,?)").run(pin.dispatchId,pin.runId,pin.revisionId,pin.bindingDigest,pin.registrationDigest,pin.ledgerInstanceId,pin.deploymentId);
 db.prepare("INSERT INTO A1RuntimeOutcomeKey VALUES(?,?,?,?,?,'active',10,1000)").run(pin.kid,pin.deploymentId,pin.signerId,pem,pin.spkiSha256);
 const tx:GrantSql={execute:async(s,...v)=>Number(db.prepare(s).run(...v).changes),query:async<T>(s:string,...v:(string|number|null)[])=>db.prepare(s).all(...v) as T[]};
 const row={...pin,contractHash:CONTRACT,journalSupplementHash:JOURNAL,protocol:"a1-model-evidence-v1",evidenceSchema:1,status:"active"};delete (row as Partial<typeof row>).nowMs;
 const insert=(r=row,rowid:number|null=null)=>{const keys=Object.keys(r);db.prepare(`INSERT OR REPLACE INTO A1ModelEvidenceProducerPolicy(rowid,${keys.join(",")}) VALUES(${["?",...keys.map(()=>"?")].join(",")})`).run(rowid,...Object.values(r));};
 return {db,other,tx,row,insert,close(){db.close();other.close();rmSync(dir,{recursive:true});}};
}
test("synthetic matching policy and each pin fail closed; no wallet changes",async()=>{const f=fixture();try{
 await ready(f.tx);await assert.rejects(read(f.tx,pin));f.insert();assert.equal((await read(f.tx,pin)).status,"active");
 for(const [k,v] of Object.entries(pin)){if(k==="nowMs")continue;await assert.rejects(read(f.tx,{...pin,[k]:v==="a".repeat(64)?"d".repeat(64):typeof v==="string"&&v.length===64?"e".repeat(64):"other"}),k);}
 assert.equal(f.db.prepare("SELECT amount FROM Wallet").get().amount,42);
 }finally{f.close();}});
test("canonical schema, missing table, TEMP shadow and extra unique indexes",async()=>{const missing=fixture(false);try{await assert.rejects(ready(missing.tx));}finally{missing.close();}
 const f=fixture();try{const sql=readFileSync(new URL("../prisma/sql/20261103_a1_model_producer_policy.sql",import.meta.url),"utf8");assert.ok(sql.includes(DDL+";"));for(const t of TRIGGERS)assert.ok(sql.includes(t+";"));
 f.db.exec("CREATE TEMP TABLE a1modelevidenceproducerpolicy(x)");await assert.rejects(ready(f.tx));f.db.exec("DROP TABLE temp.a1modelevidenceproducerpolicy; CREATE UNIQUE INDEX unexpected ON A1ModelEvidenceProducerPolicy(kid)");await assert.rejects(ready(f.tx));
 }finally{f.close();}});
test("row and rowid immutable; status and replacement are terminal",async()=>{const f=fixture();try{f.insert();
 for(const field of Object.keys(f.row).filter(k=>k!=="status"))assert.throws(()=>f.db.exec(`UPDATE A1ModelEvidenceProducerPolicy SET ${field}=${field}||'x'`),field);
 for(const alias of ["rowid","_rowid_","oid"])assert.throws(()=>f.db.exec(`UPDATE A1ModelEvidenceProducerPolicy SET ${alias}=99`));
 assert.throws(()=>f.db.exec("DELETE FROM A1ModelEvidenceProducerPolicy"));assert.throws(()=>f.insert());assert.throws(()=>f.insert({...f.row,dispatchId:"new"},1));
 f.db.exec("UPDATE A1ModelEvidenceProducerPolicy SET status='revoked'");assert.throws(()=>f.db.exec("UPDATE A1ModelEvidenceProducerPolicy SET status='active'"));assert.throws(()=>f.insert());await assert.rejects(read(f.tx,pin));
 }finally{f.close();}});
test("writer lock serializes revocation and later read observes it",async()=>{const f=fixture();try{f.insert();f.db.exec("BEGIN IMMEDIATE");await read(f.tx,pin);assert.throws(()=>f.other.exec("BEGIN IMMEDIATE"),/locked/);f.db.exec("COMMIT");f.other.exec("BEGIN IMMEDIATE;UPDATE A1ModelEvidenceProducerPolicy SET status='disabled';COMMIT");f.db.exec("BEGIN IMMEDIATE");await assert.rejects(read(f.tx,pin));f.db.exec("COMMIT");}finally{f.close();}});
test("current principal and key status are authoritative",async()=>{const f=fixture();try{f.insert();f.db.exec("UPDATE A1RuntimePrincipal SET status='revoked'");await assert.rejects(read(f.tx,pin));f.db.exec("UPDATE A1RuntimePrincipal SET status='active';UPDATE A1RuntimeOutcomeKey SET status='revoked'");await assert.rejects(read(f.tx,pin));}finally{f.close();}});

test("wrong policy hashes, protocol and schema cannot authorize",async()=>{
 for(const field of ["contractHash","journalSupplementHash","releaseManifestHash"]){const f=fixture();try{f.insert({...f.row,[field]:"f".repeat(64)});await assert.rejects(read(f.tx,pin),field);}finally{f.close();}}
 for(const [field,value] of [["protocol","other"],["evidenceSchema",2]] as const){const f=fixture();try{assert.throws(()=>f.insert({...f.row,[field]:value}));}finally{f.close();}}
});
