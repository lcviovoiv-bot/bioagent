import { installPrestartFenceFixture } from "./fixtures/prestart-fence-setup";
import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {CLOSING_SEAL_DDL,CLOSING_SEAL_TRIGGERS,readClosingSeal,assertRunNotClosing} from "../src/lib/agent/runtime/a1-closing-seal-schema";
import {closingCanonical} from "../src/lib/agent/runtime/a1-closing-seal";
import type {GrantSql} from "../src/lib/agent/runtime/a1-execution-grant-store";
function fixture(){const db=new DatabaseSync(":memory:");installPrestartFenceFixture(db);const tx:GrantSql={execute:async(s,...v)=>Number(db.prepare(s).run(...v).changes),query:async<T>(s:string,...v:(string|number|null)[])=>db.prepare(s).all(...v) as T[]};return {db,tx};}
test("closing seal explicit SQL matches canonical DDL and is immutable per run, not per dispatch",async()=>{
 const {db,tx}=fixture();try{const sql=readFileSync("prisma/sql/20261102_a1_closing_seal.sql","utf8").replaceAll("\r\n","\n").replace(/^--.*\n/,"").trim();assert.equal(sql,[CLOSING_SEAL_DDL,...CLOSING_SEAL_TRIGGERS].join(";\n")+";");db.exec(sql);
 assert.equal(await readClosingSeal(tx,"r"),null);await assertRunNotClosing(tx,"r");
 db.prepare("INSERT INTO A1ClosingSeal VALUES(?,?,?,?,?,?,?,'a1-run-closing-seal-v1')").run("r","s","{}","guardian_stop","{}","a".repeat(64),1);
 await assert.rejects(readClosingSeal(tx,"r"),/closing_seal_invalid/);await assert.rejects(assertRunNotClosing(tx,"r"),/a1_run_closing/);await assertRunNotClosing(tx,"different-run");
 assert.throws(()=>db.exec("UPDATE A1ClosingSeal SET bindingJson='changed'"),/closing_seal_immutable/);assert.throws(()=>db.exec("DELETE FROM A1ClosingSeal"),/closing_seal_immutable/);
 assert.throws(()=>db.prepare("INSERT OR REPLACE INTO A1ClosingSeal VALUES(?,?,?,?,?,?,?,'a1-run-closing-seal-v1')").run("r","other-dispatch-seal","{}","guardian_stop","{}","b".repeat(64),2),/closing_seal_immutable/);
 }finally{db.close();}
});
test("missing/tampered closing schema never means an unsealed run",async()=>{const {db,tx}=fixture();try{
 await assert.rejects(readClosingSeal(tx,"r"),/closing_seal_schema_not_ready/);db.exec(CLOSING_SEAL_DDL);for(const sql of CLOSING_SEAL_TRIGGERS)db.exec(sql);
 db.exec("ALTER TABLE A1ClosingSeal ADD COLUMN altered TEXT");await assert.rejects(assertRunNotClosing(tx,"r"),/closing_seal_schema_not_ready/);
 }finally{db.close();}});
test("inventory canonicalization retains all operation IDs and refuses unsafe integers",()=>{
 assert.equal(closingCanonical({z:BigInt(2),a:[{operationId:"old",state:"unknown"},{operationId:"new",state:"admitted"}]}),'{"a":[{"operationId":"old","state":"unknown"},{"operationId":"new","state":"admitted"}],"z":2}');
 assert.throws(()=>closingCanonical({n:BigInt(Number.MAX_SAFE_INTEGER)+BigInt(1)}),/closing_inventory_invalid/);
});


test("validated reads reject canonical/hash/identity/unknown-flag corruption but presence remains fenced",async()=>{
 const {createHash}=await import("node:crypto");
 const b={runId:"r",revisionId:"rev",dispatchId:"dispatch",revision:1,userId:"u",projectId:"p",approvedContentDigest:"a".repeat(64),requestDigest:"b".repeat(64),deploymentId:"dep",signerId:"signer",kid:"kid",keyFingerprint:"c".repeat(64),executionId:"exec",instance:"instance",startNonce:"nonce",epoch:1};
 const valid={schema:1,runId:"r",dispatches:[b],grants:[],bootstraps:[],docker:[],started:[],exec:[],registrations:[],model:[{dispatchId:"dispatch",state:"unregistered_external_highwater_unknown",admittedOperationIds:null,externalHighWaterComplete:false}],counts:{dispatches:1,docker:0,exec:0,registrations:0},externalModelHighWater:"unknown",completeExternalObligations:false,cleanupAccepted:false,financialAccepted:false};
 const cases=["valid","hash","canonical","run","flags","binding","sealId","identity","counts","model"];
 for(const kind of cases){const {db,tx}=fixture();try{
  db.exec([CLOSING_SEAL_DDL,...CLOSING_SEAL_TRIGGERS].join(";"));const i=structuredClone(valid),binding={...b};
  if(kind==="run")i.runId="foreign";if(kind==="flags")i.financialAccepted=true;if(kind==="binding")binding.userId="foreign";if(kind==="identity")i.dispatches[0].instance="foreign";if(kind==="counts")i.counts.exec=1;if(kind==="model")i.model[0].externalHighWaterComplete=true;
  const raw=kind==="canonical"?JSON.stringify(i):closingCanonical(i),hash=createHash("sha256").update(raw).digest("hex");
  db.prepare("INSERT INTO A1ClosingSeal VALUES(?,?,?,?,?,?,?,'a1-run-closing-seal-v1')").run("r",kind==="sealId"?"bad":"d".repeat(64),closingCanonical(binding),"guardian_stop",raw,kind==="hash"?"a".repeat(64):hash,1);
  if(kind==="valid")assert.ok(await readClosingSeal(tx,"r"));else await assert.rejects(readClosingSeal(tx,"r"),/closing_seal_invalid/,kind);
  await assert.rejects(assertRunNotClosing(tx,"r"),/a1_run_closing/);
 }finally{db.close();}}
});

test("missing prestart fence schema never admits an unsealed run",async()=>{
 const {db,tx}=fixture();try{
  db.exec(CLOSING_SEAL_DDL);for(const sql of CLOSING_SEAL_TRIGGERS)db.exec(sql);
  db.exec("DROP TABLE RuntimePrestartFailureFence");
  await assert.rejects(assertRunNotClosing(tx,"r"),/prestart_fence_schema_not_ready/);
 }finally{db.close();}
});
