import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Worker } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { reportModelRequest } from "../src/lib/agent/runtime/a1-model-request-report";
import { MODEL_REQUEST_TABLES, MODEL_REQUEST_TRIGGERS } from "../src/lib/agent/runtime/a1-model-request-schema";
import { MODEL_REGISTRATION_DDL, MODEL_REGISTRATION_TRIGGERS, expectedModelRegistration } from "../src/lib/agent/runtime/a1-model-registration-store";
import { OUTCOME_DISPATCH_DDL, OUTCOME_RECEIPT_DDL, OUTCOME_TRIGGERS } from "../src/lib/agent/runtime/runtime-execution-outcome-store";
import { RUNTIME_PRINCIPAL_DDL, EXECUTION_TICKET_KEY_DDL } from "../src/lib/agent/runtime/a1-runtime-principal";
const c=(v:any):string=>v===null||typeof v!=="object"?JSON.stringify(v):Array.isArray(v)?`[${v.map(c).join(",")}]`:`{${Object.keys(v).sort().map(k=>`${JSON.stringify(k)}:${c(v[k])}`).join(",")}}`;
const sha=(v:string|Buffer)=>createHash("sha256").update(v).digest("hex");const dig=(v:any)=>sha(c(v));
const read=(p:string)=>JSON.parse(Buffer.from(readFileSync(new URL(p,import.meta.url),"ascii"),"base64").toString());
function setup(path=":memory:"){
 const db=new DatabaseSync(path);db.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT); CREATE TABLE AgentPlanRevision(id TEXT,runId TEXT,revision INTEGER); CREATE TABLE Wallet(balance INTEGER); INSERT INTO Wallet VALUES(50);`);
 db.exec(readFileSync(new URL("../prisma/sql/20261103_a1_runtime_outcome_registry.sql",import.meta.url),"utf8"));
 for(const sql of [OUTCOME_DISPATCH_DDL,OUTCOME_RECEIPT_DDL,...OUTCOME_TRIGGERS,RUNTIME_PRINCIPAL_DDL,EXECUTION_TICKET_KEY_DDL,MODEL_REGISTRATION_DDL,...MODEL_REGISTRATION_TRIGGERS,...MODEL_REQUEST_TABLES,...MODEL_REQUEST_TRIGGERS])db.exec(sql);
 const dbAdapter={transaction:async<T>(fn:any):Promise<T>=>{db.exec("BEGIN IMMEDIATE");try{const v=await fn({execute:async(s:string,...a:any[])=>Number(db.prepare(s).run(...a).changes),query:async(s:string,...a:any[])=>db.prepare(s).all(...a)});db.exec("COMMIT");return v;}catch(e){db.exec("ROLLBACK");throw e;}}};
 const pair=generateKeyPairSync("ed25519"),pem=pair.publicKey.export({type:"spki",format:"pem"}).toString(),fingerprint=sha(pair.publicKey.export({type:"spki",format:"der"}));const now=1793664000000,bearer=Buffer.alloc(32,1).toString("base64url");
 const keys=new Map([["temporary-vector-key",{pem,deploymentId:"deployment",signerId:"test-only",status:"active" as const,notBeforeMs:1,notAfterMs:now+1000}]]);
 db.prepare("INSERT INTO A1RuntimeOutcomeKey VALUES(?,?,?,?,?,?,?,?)").run("temporary-vector-key","deployment","test-only",pem,fingerprint,"active",1,now+1000);
 const base=JSON.parse(read("./fixtures/a1-model-evidence-v3-vectors.b64").vectors[0].canonicalEnvelopeUtf8), i=base.identity,b=i.binding;
 const ordered=Object.fromEntries(["runId","revisionId","revision","userId","projectId","dispatchId","executionId","instance","startNonce","epoch","guardianGeneration","storageGeneration","requestDigest","approvedContentDigest","modelPolicyHash"].map(k=>[k,b[k]])) as any;
 const proj={binding:ordered,bindingDigest:i.bindingDigest,deploymentPin:i.deploymentPin},reg=expectedModelRegistration(proj);i.registrationDigest=reg.registrationDigest;
 const prepared={schema:1,bindingDigest:i.bindingDigest,registrationDigest:i.registrationDigest,policyPin:i.policyPin,deploymentPin:i.deploymentPin,inputBodySha256:i.inputBodySha256,providerBodySha256:i.providerBodySha256,model:i.model,providerProfileDigest:i.deploymentPin.providerProfileDigest,promptCeiling:i.promptCeiling,completionLimit:i.completionLimit};i.modelRequestDigest=sha("a1-model-request-v1\n"+c(prepared));base.identityDigest=dig(i);base.facts.ledger.registrationDigest=i.registrationDigest;base.facts.sending.identityDigest=base.identityDigest;
 const admission={schema:1,action:"admit",identityDigest:base.identityDigest,sequence:i.sequence,requestId:i.requestId,operationId:i.operationId,serverNowMs:100,deadlineMs:200};base.facts.sending.admissionDigest=dig(admission);
 const token=(e:any)=>{const s="a1-model-evidence-v1."+Buffer.from(c(e)).toString("base64url");return s+"."+sign(null,Buffer.from(s),pair.privateKey).toString("base64url");};
 const alloc=JSON.parse(Buffer.from(read("./fixtures/a1-model-evidence-v1-allocation.b64").token.split(".")[1],"base64url").toString());alloc.identity=i;alloc.identityDigest=base.identityDigest;alloc.facts.registrationDigest=i.registrationDigest;alloc.facts.allocation.identityDigest=base.identityDigest;const allocationToken=token(alloc),allocationId=sha("a1-model-evidence-v1\n"+c(alloc));
 db.prepare("INSERT INTO AgentRun VALUES(?,?,?)").run(b.runId,b.userId,b.projectId);db.prepare("INSERT INTO AgentPlanRevision VALUES(?,?,?)").run(b.revisionId,b.runId,b.revision);
 db.prepare("INSERT INTO RuntimeExecutionOutcomeDispatchBinding VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(b.runId,b.revisionId,b.dispatchId,b.revision,b.userId,b.projectId,b.approvedContentDigest,b.requestDigest,"deployment","test-only","temporary-vector-key",fingerprint,b.executionId,b.instance,b.startNonce,b.epoch);
 db.prepare("INSERT INTO A1RuntimePrincipal VALUES(?,?,?,?,?,?,?,?)").run("p",sha(bearer),b.instance,"deployment","test-only","temporary-vector-key",fingerprint,"active");
 db.prepare("INSERT INTO A1ModelRegistration VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(reg.dispatchId,reg.runId,reg.revisionId,reg.bindingJson,reg.bindingDigest,reg.ledgerInstanceId,reg.modelPolicyHash,reg.approvedContentDigest,reg.contextRegistryDigest,reg.providerProfileDigest,reg.registrationDigest,reg.deploymentId,reg.configVersion,reg.configHash,10);
 db.prepare("INSERT INTO A1ModelRequestAdmission VALUES(?,?,?,?,?,?,?,?,?,?)").run(b.dispatchId,i.sequence,i.requestId,i.operationId,base.identityDigest,JSON.stringify(i),allocationId,allocationToken,100,200);
 const body:any={executionId:b.executionId,instance:b.instance,startNonce:b.startNonce,epoch:b.epoch,requestDigest:b.requestDigest,guardianGeneration:b.guardianGeneration,storageGeneration:b.storageGeneration,identityDigest:base.identityDigest,sequence:i.sequence,requestId:i.requestId,operationId:i.operationId,variant:"settled",proof:token(base)};
 return {db,dbAdapter,keys,bearer,base,body,token,now,dispatch:b.dispatchId};
}
test("signed reports append once, check current authority and never change funds",async()=>{const x=setup();try{const go=(body=x.body,now=x.now)=>reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,body,()=>now);const first=await go();assert.equal(first.action,"observed");assert.equal(first.dispatchQuarantined,false);assert.equal((await go()).action,"reconcile");assert.equal((x.db.prepare("SELECT deliveryProofId FROM A1ModelRequestObservation").get() as any).deliveryProofId,null);await assert.rejects(go({...x.body,operationId:"0".repeat(64)}));await assert.rejects(go(x.body,x.now+1000));assert.equal((x.db.prepare("SELECT balance FROM Wallet").get() as any).balance,50);assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,1);}finally{x.db.close();}});
test("quarantine is atomic, permanent and survives supplemental receipt",async()=>{const x=setup();try{const q={schema:1,dispatchId:x.dispatch,identityDigest:x.base.identityDigest,reason:"delivery_ack_unknown",fact:x.base.journal,permanent:true};x.base.facts.quarantine=q;x.body.proof=x.token(x.base);const go=()=>reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,x.body,()=>x.now);assert.equal((await go()).dispatchQuarantined,true);const later=structuredClone(x.base);later.facts.delivery={schema:1,identityDigest:x.base.identityDigest,responseSha256:later.facts.ledger.call.responseSha256,responseBytes:later.facts.ledger.call.responseBytes,offerFact:later.journal,receiptFact:later.journal,nonceSha256:"a".repeat(64),receiptDigest:"b".repeat(64),controllerSessionId:"c".repeat(64),offerAttempts:1,state:"received_no_replay"};x.body.proof=x.token(later);assert.equal((await go()).dispatchQuarantined,true);assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestQuarantine").get() as any).n,1);assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,2);}finally{x.db.close();}});

test("clock sampled after lock and rechecked before commit; failures roll back",async()=>{const x=setup();try{
 let locked=false;const afterLock={transaction:async<T>(fn:any)=>x.dbAdapter.transaction(async(tx:any)=>fn({...tx,execute:async(s:string,...v:any[])=>{const n=await tx.execute(s,...v);if(s.startsWith("UPDATE main.AgentRun"))locked=true;return n;}}))};
 await assert.rejects(reportModelRequest(afterLock,x.dispatch,x.bearer,x.body,()=>{assert.equal(locked,true);return x.now+1000;}));
 for(const times of [[x.now,x.now+1000],[x.now,x.now-1]]){let j=0;await assert.rejects(reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,x.body,()=>times[j++]));assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,0);}
 const q={schema:1,dispatchId:x.dispatch,identityDigest:x.base.identityDigest,reason:"delivery_ack_unknown",fact:x.base.journal,permanent:true};x.base.facts.quarantine=q;x.body.proof=x.token(x.base);x.db.exec("CREATE TRIGGER test_quarantine_failure BEFORE INSERT ON A1ModelRequestQuarantine BEGIN SELECT RAISE(ABORT,'forced'); END");await assert.rejects(reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,x.body,()=>x.now));assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,0);assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestQuarantine").get() as any).n,0);
 }finally{x.db.close();}});
test("unknown latches quarantine and later null quarantine cannot clear it",async()=>{const x=setup();try{
 const e=structuredClone(x.base),q={schema:1,dispatchId:x.dispatch,identityDigest:x.base.identityDigest,reason:"provider_send_unknown",fact:e.journal,permanent:true};e.kind="reserved_unknown";e.facts={ledger:e.facts.ledger,sending:e.facts.sending,responseSha256:null,quarantine:q};Object.assign(e.facts.ledger.call,{status:"unknown",promptUsage:null,completionUsage:null,actualCostMicrofen:null,responseSha256:null,responseBytes:null});x.body.variant="reserved_unknown";x.body.proof=x.token(e);const call=()=>reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,x.body,()=>x.now);assert.equal((await call()).dispatchQuarantined,true);x.body.variant="settled";x.body.proof=x.token(x.base);assert.equal((await call()).dispatchQuarantined,true);assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestQuarantine").get() as any).n,1);
 }finally{x.db.close();}});
test("cross-sequence late report accepts only the immutable same-dispatch quarantine trigger",async()=>{const x=setup();try{
 const e2=structuredClone(x.base),i=e2.identity;i.sequence=2;i.requestId=sha("second request");i.operationId=sha("second operation");e2.identityDigest=dig(i);e2.facts.sending.identityDigest=e2.identityDigest;e2.facts.ledger.call.requestId=i.requestId;
 const a2={schema:1,action:"admit",identityDigest:e2.identityDigest,sequence:2,requestId:i.requestId,operationId:i.operationId,serverNowMs:300,deadlineMs:400};e2.facts.sending.admissionDigest=dig(a2);
 const row=x.db.prepare("SELECT allocationProofToken FROM A1ModelRequestAdmission WHERE sequence=1").get() as any;const alloc=JSON.parse(Buffer.from(row.allocationProofToken.split(".")[1],"base64url").toString());alloc.identity=i;alloc.identityDigest=e2.identityDigest;alloc.facts.allocation.identityDigest=e2.identityDigest;alloc.facts.allocation.previousCompletedProofId=sha("previous receipt");const at=x.token(alloc),aid=sha("a1-model-evidence-v1\n"+c(alloc));
 x.db.prepare("INSERT INTO A1ModelRequestAdmission VALUES(?,?,?,?,?,?,?,?,?,?)").run(x.dispatch,2,i.requestId,i.operationId,e2.identityDigest,JSON.stringify(i),aid,at,300,400);
 const q={schema:1,dispatchId:x.dispatch,identityDigest:e2.identityDigest,reason:"delivery_ack_unknown",fact:e2.journal,permanent:true};e2.facts.quarantine=q;
 const b2={...x.body,sequence:2,identityDigest:e2.identityDigest,requestId:i.requestId,operationId:i.operationId,proof:x.token(e2)};
 const call=(body:any)=>reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,body,()=>x.now);
 assert.equal((await call(b2)).dispatchQuarantined,true);
 const late=structuredClone(x.base);late.facts.quarantine=q;const lateBody={...x.body,proof:x.token(late)};assert.equal((await call(lateBody)).action,"observed");assert.equal((await call(lateBody)).action,"reconcile");
 for(const bad of [{...q,dispatchId:"another-dispatch"},{...q,identityDigest:sha("not admitted")},{...q,reason:"delivery_lost"},{...q,fact:{...q.fact,eventDigest:sha("changed event")}}]){const v=structuredClone(x.base);v.facts.quarantine=bad;await assert.rejects(call({...x.body,proof:x.token(v)}));}
 assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,2);assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestQuarantine").get() as any).n,1);
 }finally{x.db.close();}});

test("commit_unknown and proven_absent are observed with permanent quarantine",async()=>{for(const kind of ["commit_unknown","proven_absent"] as const){const x=setup();try{
 const e=structuredClone(x.base),admission={schema:1,action:"admit",identityDigest:e.identityDigest,sequence:e.identity.sequence,requestId:e.identity.requestId,operationId:e.identity.operationId,serverNowMs:100,deadlineMs:200};const barrier={schema:1,identityDigest:e.identityDigest,admissionDigest:dig(admission),state:"never_armed_barrier",fact:e.journal};const q={schema:1,dispatchId:x.dispatch,identityDigest:e.identityDigest,reason:kind==="proven_absent"?"proven_absent":"reservation_unresolved",fact:e.journal,permanent:true};e.kind=kind;
 if(kind==="commit_unknown")e.facts={ledger:null,allocationBarrier:barrier,quarantine:q};else {const ledger=structuredClone(e.facts.ledger);ledger.presence="absent";ledger.call=null;ledger.approval.sealed=true;e.facts={ledger,allocationBarrier:barrier,child:{schema:1,senderInstanceId:null,state:"never_created",operationId:e.identity.operationId,wasArmed:false,denyEpoch:1,controlSequence:null,exitCode:null},quarantine:q};}
 const body={...x.body,variant:kind,proof:x.token(e)};const call=()=>reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,body,()=>x.now);const result=await call();assert.equal(result.variant,kind);assert.equal(result.dispatchQuarantined,true);assert.equal((await call()).action,"reconcile");const row=x.db.prepare("SELECT ledgerProjectionDigest,responseSha256 FROM A1ModelRequestObservation").get() as any;assert.equal(row.responseSha256,null);assert.equal(row.ledgerProjectionDigest===null,kind==="commit_unknown");
 }finally{x.db.close();}}});
test("a real allocation on another dispatch cannot establish a quarantine trigger",async()=>{const x=setup();try{
 const source=x.db.prepare("SELECT allocationProofToken FROM A1ModelRequestAdmission WHERE sequence=1").get() as any;const alloc=JSON.parse(Buffer.from(source.allocationProofToken.split(".")[1],"base64url").toString());const i=alloc.identity;i.binding.dispatchId="different-dispatch";i.bindingDigest=dig(i.binding);i.registrationDigest=expectedModelRegistration({binding:i.binding,bindingDigest:i.bindingDigest,deploymentPin:i.deploymentPin}).registrationDigest;
 const p={schema:1,bindingDigest:i.bindingDigest,registrationDigest:i.registrationDigest,policyPin:i.policyPin,deploymentPin:i.deploymentPin,inputBodySha256:i.inputBodySha256,providerBodySha256:i.providerBodySha256,model:i.model,providerProfileDigest:i.deploymentPin.providerProfileDigest,promptCeiling:i.promptCeiling,completionLimit:i.completionLimit};i.modelRequestDigest=sha("a1-model-request-v1\n"+c(p));i.requestId=sha("other request");i.operationId=sha("other operation");alloc.identityDigest=dig(i);alloc.facts.registrationDigest=i.registrationDigest;alloc.facts.allocation.identityDigest=alloc.identityDigest;const token=x.token(alloc),proofId=sha("a1-model-evidence-v1\n"+c(alloc));
 x.db.prepare("INSERT INTO A1ModelRequestAdmission VALUES(?,?,?,?,?,?,?,?,?,?)").run("different-dispatch",1,i.requestId,i.operationId,alloc.identityDigest,JSON.stringify(i),proofId,token,100,200);
 const late=structuredClone(x.base);late.facts.quarantine={schema:1,dispatchId:x.dispatch,identityDigest:alloc.identityDigest,reason:"delivery_lost",fact:late.journal,permanent:true};await assert.rejects(reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,{...x.body,proof:x.token(late)},()=>x.now));assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,0);
 }finally{x.db.close();}});

test("two SQLite connections wait on a real write lock and reject a key expired during the wait",async()=>{
 const dir=mkdtempSync(join(tmpdir(),"model-report-lock-"));const x=setup(join(dir,"race.sqlite"));let worker:Worker|undefined;
 try{
  x.db.exec("PRAGMA busy_timeout=5000");
  worker=new Worker(`const {parentPort,workerData}=require('node:worker_threads'); const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(workerData); db.exec('PRAGMA busy_timeout=5000'); db.exec('BEGIN IMMEDIATE'); parentPort.postMessage('locked'); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,1500); db.exec('COMMIT'); db.close(); parentPort.postMessage('released');`,{eval:true,workerData:join(dir,"race.sqlite")});
  await new Promise<void>((resolve,reject)=>{worker!.once("message",m=>m==="locked"?resolve():reject(Error("lock not acquired")));worker!.once("error",reject);});
  const wall=Date.now(),expires=x.now+1000;let firstClock:number|undefined;const clock=()=>{const t=x.now+(Date.now()-wall);firstClock??=t;return t;};
  assert.ok(x.now<expires,"key must be valid when report starts");
  await assert.rejects(reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,x.body,clock));
  assert.ok(firstClock!==undefined && firstClock>=expires,"first clock reading must occur after lock wait and expiry");
  assert.ok(Date.now()-wall>=500,"report must actually have waited for the lock");
  assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,0);assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestQuarantine").get() as any).n,0);assert.equal((x.db.prepare("SELECT balance FROM Wallet").get() as any).balance,50);
 }finally{if(worker)await worker.terminate();x.db.close();rmSync(dir,{recursive:true,force:true});}
});
test("oversized settled evidence requires signed quarantine and cannot include delivery",async()=>{const x=setup();try{
 const e=structuredClone(x.base);e.facts.ledger.call.responseBytes=24001;const call=()=>reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,{...x.body,proof:x.token(e)},()=>x.now);await assert.rejects(call());assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,0);
 e.facts.quarantine={schema:1,dispatchId:x.dispatch,identityDigest:e.identityDigest,reason:"delivery_oversize",fact:e.journal,permanent:true};e.facts.delivery={schema:1,identityDigest:e.identityDigest,responseSha256:e.facts.ledger.call.responseSha256,responseBytes:24001,offerFact:e.journal,receiptFact:e.journal,nonceSha256:"a".repeat(64),receiptDigest:"b".repeat(64),controllerSessionId:"c".repeat(64),offerAttempts:1,state:"received_no_replay"};await assert.rejects(call());e.facts.delivery=null;assert.equal((await call()).dispatchQuarantined,true);assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestQuarantine").get() as any).n,1);
 }finally{x.db.close();}});
test("report journal must match the first allocation, even if internally consistent",async()=>{const x=setup();try{
 const e=structuredClone(x.base),other=sha("different journal");e.journal.journalInstanceId=other;e.facts.sending.fact.journalInstanceId=other;await assert.rejects(reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,{...x.body,proof:x.token(e)},()=>x.now));assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,0);
 }finally{x.db.close();}});
test("missing first allocation fails closed even for an otherwise valid sequence two",async()=>{const x=setup();try{
 const e=structuredClone(x.base),i=e.identity;i.sequence=2;i.requestId=sha("second request missing first");i.operationId=sha("second operation missing first");e.identityDigest=dig(i);e.facts.sending.identityDigest=e.identityDigest;e.facts.ledger.call.requestId=i.requestId;e.facts.sending.admissionDigest=dig({schema:1,action:"admit",identityDigest:e.identityDigest,sequence:2,requestId:i.requestId,operationId:i.operationId,serverNowMs:300,deadlineMs:400});
 const first=x.db.prepare("SELECT allocationProofToken FROM A1ModelRequestAdmission").get() as any;const alloc=JSON.parse(Buffer.from(first.allocationProofToken.split(".")[1],"base64url").toString());alloc.identity=i;alloc.identityDigest=e.identityDigest;alloc.facts.allocation.identityDigest=e.identityDigest;alloc.facts.allocation.previousCompletedProofId=sha("previous");const token=x.token(alloc),proofId=sha("a1-model-evidence-v1\n"+c(alloc));x.db.prepare("INSERT INTO A1ModelRequestAdmission VALUES(?,?,?,?,?,?,?,?,?,?)").run(x.dispatch,2,i.requestId,i.operationId,e.identityDigest,JSON.stringify(i),proofId,token,300,400);
 x.db.exec("DROP TRIGGER A1ModelRequestAdmission_no_delete");x.db.exec("DELETE FROM A1ModelRequestAdmission WHERE sequence=1");x.db.exec(MODEL_REQUEST_TRIGGERS.find(s=>s.includes("A1ModelRequestAdmission_no_delete"))!);
 await assert.rejects(reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,{...x.body,sequence:2,identityDigest:e.identityDigest,requestId:i.requestId,operationId:i.operationId,proof:x.token(e)},()=>x.now));assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,0);
 }finally{x.db.close();}});

test("current and quarantine-trigger allocations must both match the first journal",async()=>{const x=setup();try{
 const e=structuredClone(x.base),i=e.identity;i.sequence=2;i.requestId=sha("wrong journal request");i.operationId=sha("wrong journal operation");e.identityDigest=dig(i);e.facts.sending.identityDigest=e.identityDigest;e.facts.ledger.call.requestId=i.requestId;e.facts.sending.admissionDigest=dig({schema:1,action:"admit",identityDigest:e.identityDigest,sequence:2,requestId:i.requestId,operationId:i.operationId,serverNowMs:300,deadlineMs:400});
 const first=x.db.prepare("SELECT allocationProofToken FROM A1ModelRequestAdmission").get() as any;const alloc=JSON.parse(Buffer.from(first.allocationProofToken.split(".")[1],"base64url").toString());alloc.identity=i;alloc.identityDigest=e.identityDigest;alloc.facts.allocation.identityDigest=e.identityDigest;alloc.facts.allocation.previousCompletedProofId=sha("prior proof");const other=sha("different allocation journal");alloc.journal.journalInstanceId=other;alloc.facts.allocation.fact.journalInstanceId=other;const token=x.token(alloc),proofId=sha("a1-model-evidence-v1\n"+c(alloc));x.db.prepare("INSERT INTO A1ModelRequestAdmission VALUES(?,?,?,?,?,?,?,?,?,?)").run(x.dispatch,2,i.requestId,i.operationId,e.identityDigest,JSON.stringify(i),proofId,token,300,400);
 const call=(body:any)=>reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,body,()=>x.now);
 await assert.rejects(call({...x.body,sequence:2,identityDigest:e.identityDigest,requestId:i.requestId,operationId:i.operationId,proof:x.token(e)}));
 const late=structuredClone(x.base);late.facts.quarantine={schema:1,dispatchId:x.dispatch,identityDigest:e.identityDigest,reason:"delivery_lost",fact:late.journal,permanent:true};await assert.rejects(call({...x.body,proof:x.token(late)}));
 assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,0);assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestQuarantine").get() as any).n,0);
 }finally{x.db.close();}});

test("registry schema and key authority fail closed; retired dispatches remain observable",async()=>{
 for(const mode of ["missing","revoked","disabled","before-window","expired","retired","temp-shadow"]){const x=setup();try{
  if(mode==="missing") x.db.exec("DROP TABLE main.A1RuntimeOutcomeKey");
  if(mode==="revoked"||mode==="disabled"||mode==="retired") x.db.prepare("UPDATE main.A1RuntimeOutcomeKey SET status=?").run(mode);
  if(mode==="temp-shadow") x.db.exec("CREATE TEMP TABLE A1RuntimeOutcomeKey(kid TEXT); INSERT INTO temp.A1RuntimeOutcomeKey VALUES('fake')");
  const now=mode==="before-window"?0:mode==="expired"?x.now+1000:x.now;
  const call=()=>reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,x.body,()=>now);
  if(mode==="retired") assert.equal((await call()).action,"observed"); else await assert.rejects(call());
  assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,mode==="retired"?1:0);
 }finally{x.db.close();}}
});

test("same transaction re-reads registry and rolls back observation and quarantine on revocation",async()=>{
 const x=setup();try{
  x.base.facts.quarantine={schema:1,dispatchId:x.dispatch,identityDigest:x.base.identityDigest,reason:"delivery_ack_unknown",fact:x.base.journal,permanent:true};x.body.proof=x.token(x.base);
  let changed=false;
  const adapter={transaction:async<T>(fn:any)=>x.dbAdapter.transaction(async(tx:any)=>fn({...tx,execute:async(s:string,...args:any[])=>{
   const n=await tx.execute(s,...args);
   if(s.startsWith("INSERT INTO main.A1ModelRequestQuarantine")){await tx.execute("UPDATE main.A1RuntimeOutcomeKey SET status='revoked'");changed=true;}
   return n;
  }}))};
  await assert.rejects(reportModelRequest(adapter,x.dispatch,x.bearer,x.body,()=>x.now));assert.equal(changed,true);
  assert.equal((x.db.prepare("SELECT status FROM main.A1RuntimeOutcomeKey").get() as any).status,"active");
  assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestObservation").get() as any).n,0);
  assert.equal((x.db.prepare("SELECT count(*) n FROM A1ModelRequestQuarantine").get() as any).n,0);
 }finally{x.db.close();}
});

test("temporary principal shadow cannot supply authenticated authority",async()=>{const x=setup();try{
 x.db.exec("CREATE TEMP TABLE A1RuntimePrincipal AS SELECT * FROM main.A1RuntimePrincipal");
 await assert.rejects(reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,x.body,()=>x.now));
 assert.equal((x.db.prepare("SELECT count(*) n FROM main.A1ModelRequestObservation").get() as any).n,0);
}finally{x.db.close();}});

test("lowercase temporary active principal cannot shadow revoked main principal",async()=>{const x=setup();try{
 x.db.exec("CREATE TEMP TABLE a1runtimeprincipal AS SELECT * FROM main.A1RuntimePrincipal; UPDATE main.A1RuntimePrincipal SET status='revoked'");
 await assert.rejects(reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,x.body,()=>x.now));
 assert.equal((x.db.prepare("SELECT count(*) n FROM main.A1ModelRequestObservation").get() as any).n,0);
}finally{x.db.close();}});

test("final clock rejects key expiry during delayed second registry read and rolls back",async()=>{const x=setup();try{
 x.base.facts.quarantine={schema:1,dispatchId:x.dispatch,identityDigest:x.base.identityDigest,reason:"delivery_ack_unknown",fact:x.base.journal,permanent:true};x.body.proof=x.token(x.base);
 let reads=0;const wall=Date.now();
 const adapter={transaction:async<T>(fn:any)=>x.dbAdapter.transaction(async(tx:any)=>fn({...tx,query:async(s:string,...args:any[])=>{
  const rows=await tx.query(s,...args);if(s.startsWith("SELECT * FROM main.A1RuntimeOutcomeKey")&&++reads===2)await new Promise(resolve=>setTimeout(resolve,1200));return rows;
 }}))};
 await assert.rejects(reportModelRequest(adapter,x.dispatch,x.bearer,x.body,()=>x.now+Date.now()-wall));assert.equal(reads,2);
 assert.equal((x.db.prepare("SELECT count(*) n FROM main.A1ModelRequestObservation").get() as any).n,0);
 assert.equal((x.db.prepare("SELECT count(*) n FROM main.A1ModelRequestQuarantine").get() as any).n,0);
}finally{x.db.close();}});
test("lowercase temporary registration copy cannot shadow the main registration",async()=>{const x=setup();try{
 x.db.exec("CREATE TEMP TABLE a1modelregistration AS SELECT * FROM main.A1ModelRegistration");
 await assert.rejects(reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,x.body,()=>x.now));
 assert.equal((x.db.prepare("SELECT count(*) n FROM main.A1ModelRequestObservation").get() as any).n,0);
}finally{x.db.close();}});

test("TEMP trigger cannot revive a revoked principal during the run writer lock",async()=>{const x=setup();try{
 x.db.exec("UPDATE main.A1RuntimePrincipal SET status='revoked'; CREATE TEMP TRIGGER revive AFTER UPDATE ON main.AgentRun BEGIN UPDATE A1RuntimePrincipal SET status='active'; END");
 await assert.rejects(reportModelRequest(x.dbAdapter,x.dispatch,x.bearer,x.body,()=>x.now));
 assert.equal((x.db.prepare("SELECT status FROM main.A1RuntimePrincipal").get() as any).status,"revoked");
 assert.equal((x.db.prepare("SELECT count(*) n FROM main.A1ModelRequestObservation").get() as any).n,0);
 assert.equal((x.db.prepare("SELECT count(*) n FROM main.A1ModelRequestQuarantine").get() as any).n,0);
}finally{x.db.close();}});
