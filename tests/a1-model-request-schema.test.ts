import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { MODEL_REQUEST_TABLES, MODEL_REQUEST_TRIGGERS, assertModelRequestSchema } from "../src/lib/agent/runtime/a1-model-request-schema";
import type { GrantSql } from "../src/lib/agent/runtime/a1-execution-grant-store";

function fixture() {
 const db=new DatabaseSync(":memory:");
 const tx:GrantSql={execute:async(sql,...args)=>Number(db.prepare(sql).run(...args).changes),query:async<T>(sql:string,...args:(string|number|null)[])=>db.prepare(sql).all(...args) as T[]};
 const sql=readFileSync("prisma/sql/20261103_a1_model_request.sql","utf8").replaceAll("\r\n","\n").replace(/^--.*\n/,"").trim();
 assert.equal(sql,[...MODEL_REQUEST_TABLES,...MODEL_REQUEST_TRIGGERS].join(";\n")+";");
 db.exec(sql);return {db,tx};
}
const hex=(s:string)=>createHash("sha256").update(s).digest("hex");
function admission(db:DatabaseSync,dispatch="d",sequence=1){db.prepare("INSERT INTO A1ModelRequestAdmission VALUES(?,?,?,?,?,?,?,?,100,200)").run(dispatch,sequence,hex("request-"+dispatch),hex("operation-"+dispatch),hex("identity-"+dispatch),"{}",hex("allocation-"+dispatch),"synthetic-token");}
function observation(db:DatabaseSync,dispatch="d",variant="commit_unknown"){
 db.prepare("INSERT INTO A1ModelRequestObservation VALUES(?,?,?,?,?,?,NULL,NULL,NULL,101)").run(hex("proof-"+dispatch),"synthetic-token",dispatch,1,hex("identity-"+dispatch),variant);
}
test("canonical migration and missing or altered guard fail closed",async()=>{
 const {db,tx}=fixture();try{await assertModelRequestSchema(tx);db.exec("DROP TRIGGER A1ModelRequestAdmission_no_delete");await assert.rejects(assertModelRequestSchema(tx),/model_request_schema_not_ready/);}finally{db.close();}
});
test("immutable metadata rejects rowid replacement, updates, deletion and unbound observations",()=>{
 const {db}=fixture();try{
  db.exec("PRAGMA recursive_triggers=OFF");admission(db);observation(db);
  db.prepare("INSERT INTO A1ModelRequestQuarantine VALUES(?,?,?,?,?)").run("d",hex("proof-d"),hex("quarantine-d"),"reservation_unresolved",102);
  for(const table of ["A1ModelRequestAdmission","A1ModelRequestObservation","A1ModelRequestQuarantine"]){assert.throws(()=>db.exec(`UPDATE ${table} SET rowid=rowid+1`));assert.throws(()=>db.exec(`DELETE FROM ${table}`));}
  admission(db,"other");observation(db,"other");
  for(const alias of ["rowid","_rowid_","oid"]){
   assert.throws(()=>db.exec(`INSERT OR REPLACE INTO A1ModelRequestAdmission (${alias},dispatchId,sequence,requestId,operationId,identityDigest,identityJson,allocationProofId,allocationProofToken,admittedAtMs,deadlineMs) SELECT ${alias},'third',1,'other-request','other-operation','other-identity','{}','other-proof','synthetic-token',100,200 FROM A1ModelRequestAdmission WHERE dispatchId='d'`),/model_request_immutable/);
   assert.throws(()=>db.exec(`INSERT OR REPLACE INTO A1ModelRequestObservation (${alias},proofId,proofToken,dispatchId,sequence,identityDigest,variant,ledgerProjectionDigest,responseSha256,deliveryProofId,observedAtMs) SELECT ${alias},'other-proof',proofToken,dispatchId,sequence,identityDigest,variant,ledgerProjectionDigest,responseSha256,deliveryProofId,observedAtMs FROM A1ModelRequestObservation WHERE dispatchId='d'`),/model_request_immutable/);
   assert.throws(()=>db.exec(`INSERT OR REPLACE INTO A1ModelRequestQuarantine (${alias},dispatchId,proofId,quarantineDigest,reason,quarantinedAtMs) SELECT ${alias},'other',(SELECT proofId FROM A1ModelRequestObservation WHERE dispatchId='other'),quarantineDigest,reason,quarantinedAtMs FROM A1ModelRequestQuarantine WHERE dispatchId='d'`),/model_request_immutable/);
  }
  assert.throws(()=>observation(db,"missing"));
  assert.throws(()=>db.prepare("INSERT INTO A1ModelRequestAdmission VALUES(?,?,?,?,?,?,?,?,100,200)").run("d",2,"r2","o2","i2","{}","p2","synthetic-token"),/model_request_quarantined/);
  assert.throws(()=>db.prepare("INSERT INTO A1ModelRequestAdmission VALUES(?,?,?,?,?,?,?,?,?,?)").run("z",1,hex("r"),hex("o"),hex("i"),"{}",hex("p"),"synthetic-token",9007199254740990n,9007199254740992n),/CHECK constraint failed/);
  assert.equal(Number((db.prepare("SELECT COUNT(*) n FROM A1ModelRequestQuarantine").get() as {n:number}).n),1);
 }finally{db.close();}
});

test("quarantine is bound to an observation and survives supplemental settled evidence",()=>{
 const {db}=fixture();try{
  admission(db);observation(db);
  assert.throws(()=>db.prepare("INSERT INTO A1ModelRequestQuarantine VALUES(?,?,?,?,?)").run("d",hex("unknown-proof"),hex("q"),"reservation_unresolved",102),/model_request_binding_invalid/);
  assert.throws(()=>db.prepare("INSERT INTO A1ModelRequestQuarantine VALUES(?,?,?,?,?)").run("d",hex("proof-d"),hex("q"),"invented",102),/CHECK constraint failed/);
  db.prepare("INSERT INTO A1ModelRequestQuarantine VALUES(?,?,?,?,?)").run("d",hex("proof-d"),hex("q"),"reservation_unresolved",102);
  db.prepare("INSERT INTO A1ModelRequestObservation VALUES(?,?,?,?,?,?,?,?,?,?)").run(hex("supplement"),"synthetic-token","d",1,hex("identity-d"),"settled",hex("ledger"),hex("response"),hex("delivery"),103);
  assert.equal(Number((db.prepare("SELECT COUNT(*) n FROM A1ModelRequestQuarantine WHERE dispatchId='d'").get() as {n:number}).n),1);
  assert.throws(()=>db.prepare("INSERT INTO A1ModelRequestAdmission VALUES(?,?,?,?,?,?,?,?,100,200)").run("d",2,hex("r2"),hex("o2"),hex("i2"),"{}",hex("p2"),"synthetic-token"),/model_request_quarantined/);
 }finally{db.close();}
});

test("unexpected unique index fails schema readiness before an implicit REPLACE",async()=>{
 const {db,tx}=fixture();try{
  admission(db);db.exec("CREATE UNIQUE INDEX extra_identity_json ON A1ModelRequestAdmission(identityJson)");
  await assert.rejects(assertModelRequestSchema(tx),/model_request_schema_not_ready/);
 }finally{db.close();}
});

test("proof token byte bounds reject empty and oversized evidence",()=>{
 const {db}=fixture();try{
  const write=(id:string,token:string)=>db.prepare("INSERT INTO A1ModelRequestAdmission VALUES(?,?,?,?,?,?,?,?,100,200)").run(id,1,hex("r"+id),hex("o"+id),hex("i"+id),"{}",hex("p"+id),token);
  assert.throws(()=>write("empty",""),/CHECK constraint failed/);
  assert.throws(()=>write("large","x".repeat(16385)),/CHECK constraint failed/);
  assert.throws(()=>write("multibyte","研".repeat(5462)),/CHECK constraint failed/);
  write("max","x".repeat(16384));
 }finally{db.close();}
});

test("TEMP table shadowing the model ledger metadata fails closed",async()=>{
 const {db,tx}=fixture();try{
  db.exec("CREATE TEMP TABLE A1ModelRequestAdmission(dispatchId TEXT)");
  await assert.rejects(assertModelRequestSchema(tx),/model_request_schema_not_ready/);
 }finally{db.close();}
});

test("case-variant TEMP table and view shadowing are rejected",async()=>{
 for(const sql of ["CREATE TEMP TABLE a1modelrequestadmission(dispatchId TEXT)","CREATE TEMP VIEW a1modelrequestobservation AS SELECT 1 AS proofId"]){
  const {db,tx}=fixture();try{db.exec(sql);await assert.rejects(assertModelRequestSchema(tx),/model_request_schema_not_ready/);}finally{db.close();}
 }
});
