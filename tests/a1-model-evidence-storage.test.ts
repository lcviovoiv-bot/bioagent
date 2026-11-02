import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash,createPublicKey} from "node:crypto";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {DatabaseSync} from "node:sqlite";
import {verifyModelEvidence,authenticatedModelEvidence} from "../src/lib/agent/runtime/a1-model-evidence";
import {assertModelRequestSchema} from "../src/lib/agent/runtime/a1-model-request-schema";
import type {GrantSql} from "../src/lib/agent/runtime/a1-execution-grant-store";

function vector(path:string,expectedSha:string){const raw=Buffer.from(readFileSync(new URL(path,import.meta.url),"utf8"),"base64");assert.equal(createHash("sha256").update(raw).digest("hex"),expectedSha);return JSON.parse(raw.toString("utf8"));}
function canonical(v:any):string {if(v===null||typeof v!=="object")return JSON.stringify(v);if(Array.isArray(v))return "["+v.map(canonical).join(",")+"]";return "{"+Object.keys(v).sort().map(k=>JSON.stringify(k)+":"+canonical(v[k])).join(",")+"}";}
function authenticate(token:string,vector:any){const envelope=JSON.parse(Buffer.from(token.split(".")[1],"base64url").toString("utf8"));const pub=createPublicKey({key:Buffer.from(vector.publicKeySpkiBase64url,"base64url"),format:"der",type:"spki"});const fingerprint=createHash("sha256").update(pub.export({format:"der",type:"spki"})).digest("hex");assert.equal(fingerprint,vector.spkiFingerprint);const expected={deploymentId:envelope.deploymentId,signerId:envelope.signerId,kid:envelope.kid,keyFingerprint:fingerprint};const keys=new Map([[envelope.kid,{pem:pub.export({type:"spki",format:"pem"}).toString(),deploymentId:envelope.deploymentId,signerId:envelope.signerId,status:"active" as const,notBeforeMs:1,notAfterMs:envelope.issuedAtMs+1000}]]);return authenticatedModelEvidence(verifyModelEvidence(token,keys,expected,envelope.issuedAtMs));}
test("synthetic signed proof tokens survive SQLite reopen and are reverified",async()=>{
 const a=vector("./fixtures/a1-model-evidence-v1-allocation.b64","91152170bc39b410323cbd779bed832a0389c91d61317542f1262e86cc736b44");
 const b=vector("./fixtures/a1-model-evidence-v3-vectors.b64","244f5797a01a225b72166bff5510da199514558c5b031a77285b190d142972ce");
 assert.equal(a.testOnly,true);assert.equal(b.testOnly,true);assert.equal(b.syntheticLedgerFacts,true);
 const alloc=authenticate(a.token,a),result=authenticate(b.vectors[0].token,b),identity=alloc.envelope.identity as any;assert.equal(alloc.envelope.identityDigest,result.envelope.identityDigest);
 const dir=mkdtempSync(join(tmpdir(),"model-evidence-store-")),path=join(dir,"owned.sqlite");let db=new DatabaseSync(path);
 try{
  db.exec(readFileSync("prisma/sql/20261103_a1_model_request.sql","utf8"));
  db.prepare("INSERT INTO A1ModelRequestAdmission VALUES(?,?,?,?,?,?,?,?,?,?)").run(identity.binding.dispatchId,identity.sequence,identity.requestId,identity.operationId,alloc.envelope.identityDigest,JSON.stringify(identity),alloc.proofId,alloc.token,100,200);
  const ledger=(result.envelope.facts as any).ledger,call=ledger.call;
  const projectionDigest=createHash("sha256").update(canonical(ledger)).digest("hex");
  db.prepare("INSERT INTO A1ModelRequestObservation VALUES(?,?,?,?,?,?,?,?,?,?)").run(result.proofId,result.token,identity.binding.dispatchId,identity.sequence,result.envelope.identityDigest,"settled",projectionDigest,call.responseSha256,null,101);
  db.close();db=new DatabaseSync(path);
  const tx:GrantSql={execute:async(s,...v)=>Number(db.prepare(s).run(...v).changes),query:async<T>(s:string,...v:(string|number|null)[])=>db.prepare(s).all(...v) as T[]};await assertModelRequestSchema(tx);
  const readA=db.prepare("SELECT allocationProofToken,allocationProofId FROM A1ModelRequestAdmission").get() as {allocationProofToken:string;allocationProofId:string};
  const readB=db.prepare("SELECT proofToken,proofId,ledgerProjectionDigest FROM A1ModelRequestObservation").get() as {proofToken:string;proofId:string;ledgerProjectionDigest:string};
  assert.equal(readA.allocationProofToken,a.token);assert.equal(authenticate(readA.allocationProofToken,a).proofId,readA.allocationProofId);
  assert.equal(readB.proofToken,b.vectors[0].token);const reverified=authenticate(readB.proofToken,b);assert.equal(reverified.proofId,readB.proofId);
  assert.equal(createHash("sha256").update(canonical((reverified.envelope.facts as any).ledger)).digest("hex"),readB.ledgerProjectionDigest);
  assert.throws(()=>authenticate(readB.proofToken.slice(0,-1)+"!",b));
 }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});
