import {test} from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createHash,generateKeyPairSync,sign,verify} from "node:crypto";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import type {GrantSql,GrantDatabase} from "../src/lib/agent/runtime/a1-execution-grant-store";
import {EXECUTION_GRANT_SQLITE_DDL} from "../src/lib/agent/runtime/a1-execution-grant-schema";
import {CLOSE_EVIDENCE_DDL,CLOSE_INTENT_DDL,CLOSE_INDEX_DDLS,prepareRuntimeClose} from "../src/lib/agent/runtime/runtime-billing-close-intent";
import {FINANCIAL_CLOSE_DDL,CLOSE_INVENTORY,stableCloseJson,type ModelCloseInventoryAdapter} from "../src/lib/agent/runtime/runtime-close-obligations";
import {freezeRuntimeChargePolicy,actualCustomerCharge,runtimeChargeApprovalDigest} from "../src/lib/agent/runtime/runtime-charge-policy";
import {executionOutcomeSigningInput,verifyExecutionOutcomeReceipt,authenticatedExecutionOutcome,type ExecutionOutcomePayload,type ExecutionOutcomeKeyRegistry} from "../src/lib/agent/runtime/a1-execution-outcome-receipt";
import {CLOSE_FACTS,closeWitnessSigningInput,verifyCloseWitness,type CloseWitness,type CloseWitnessRegistry,unavailableCloseBacking} from "../src/lib/agent/runtime/runtime-close-witness";
import {requestFinancialClose,recordFinancialCloseWitness,finalizeFinancialClose,validateFinancialCloseProof,loadVerifiedFinancialCloseWitnesses,type FinancialCloseAuthorityReader} from "../src/lib/agent/runtime/runtime-close-producer";
import {sealPrestartFailure} from "../src/lib/agent/runtime/runtime-prestart-failure-close";

// Explicit synthetic authority fixture. This is NOT a daemon/issuer/provider
// integration or production funding-isolation evidence. Its durable backing is
// a real second SQLite database with append-only journal rows.
const modelFixture:ModelCloseInventoryAdapter={async read(){return {schemaVersion:"empty-model-fixture-v1",allocations:[]};},async validateObservations(){/* Explicit empty-model synthetic fixture only. */}};
const policy={version:1,runId:"r",approvalDigest:"a".repeat(64),rateVersion:"fixture-v1",pipelineFen:800,fenPerCoreHour:5,modelPayer:"platform",computeMeter:"cpu_millis"} as const;
async function fixture(){
 const dir=mkdtempSync(join(tmpdir(),"financial-close-")),path=join(dir,"node.sqlite");
 const sql=new DatabaseSync(path),other=new DatabaseSync(path),journal=new DatabaseSync(join(dir,"authority.sqlite"));
 sql.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,planId TEXT,status TEXT,billingJobId TEXT,endedAt INTEGER,startedAt INTEGER,attempt INTEGER,workerLeaseToken TEXT,workerLeaseUntil INTEGER);
 CREATE TABLE Job(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,planId TEXT,adapter TEXT,externalId TEXT,workflowMetaJson TEXT);
 CREATE TABLE TaskBill(id TEXT PRIMARY KEY,jobId TEXT,userId TEXT,status TEXT,billingAuthority TEXT,controlBillId TEXT,frozenFen INTEGER);
 CREATE TABLE WalletLedger(id TEXT PRIMARY KEY,billId TEXT,userId TEXT,kind TEXT,amountFen INTEGER);
 CREATE TABLE UserWallet(userId TEXT PRIMARY KEY,frozenFen INTEGER,balanceFen INTEGER);
 CREATE TABLE RuntimeFundingOrigin(runId TEXT,jobId TEXT,userId TEXT,projectId TEXT,epochId TEXT,authority TEXT);
 CREATE TABLE RuntimeFundingEpoch(epochId TEXT PRIMARY KEY,state TEXT,evidenceJson TEXT);
 CREATE TABLE RuntimeFundingDecision(runId TEXT,jobId TEXT,userId TEXT,projectId TEXT,epochId TEXT,kind TEXT,billId TEXT,freezeLedgerId TEXT,amountFen INTEGER,payloadDigest TEXT);
 CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,revision INTEGER,status TEXT,planJson TEXT,budgetJson TEXT,inputHash TEXT,approvedByUserId TEXT,approvedAt INTEGER);
 CREATE TABLE RuntimeExecutionProvenance(runId TEXT,userId TEXT,projectId TEXT,state TEXT);
 CREATE TABLE A1DispatchEpoch(id INTEGER PRIMARY KEY,epoch INTEGER);
 INSERT INTO AgentRun VALUES('r','u','p','plan','approving',NULL,NULL,NULL,0,NULL,NULL);
 INSERT INTO Job VALUES('j','u','p','plan','agent-runtime','agent-runtime:r','{}');
 INSERT INTO TaskBill VALUES('b','j','u','running','local','',900);
 INSERT INTO WalletLedger VALUES('freeze','b','u','freeze',900);
 INSERT INTO UserWallet VALUES('u',900,100);
 INSERT INTO RuntimeFundingOrigin VALUES('r','j','u','p','epoch','local');
 INSERT INTO RuntimeFundingEpoch VALUES('epoch','active','synthetic fixture only');
 INSERT INTO AgentPlanRevision VALUES('rev','r',1,'approved','{}','{}','input','u',1); INSERT INTO A1DispatchEpoch VALUES(1,42);
 INSERT INTO RuntimeExecutionProvenance VALUES('r','u','p','pristine');`);
 sql.exec(EXECUTION_GRANT_SQLITE_DDL);sql.exec(CLOSE_EVIDENCE_DDL);sql.exec(CLOSE_INTENT_DDL);for(const ddl of CLOSE_INDEX_DDLS)sql.exec(ddl);
 for(const name of ["20261028_a1_model_approval.sql","20261030_a1_registration_receipt.sql","20261102_a1_model_registration.sql","20261102_runtime_execution_outcome.sql","20261102_a1_guardian_bootstrap.sql","20261102_a1_effect_admission.sql","20261102_a1_exec_admission.sql","20261102_a1_started_effect.sql"])sql.exec(readFileSync(`prisma/sql/${name}`,"utf8"));
 // Existing guard verifies exact prestart schema. A missing fence does not mean
 // it is safe to omit the installation.
 sql.exec(readFileSync("prisma/sql/20261102_runtime_prestart_failure_fence.sql","utf8"));
 for(const ddl of FINANCIAL_CLOSE_DDL)sql.exec(ddl);
 const tx:GrantSql={execute:async(s,...v)=>Number(sql.prepare(s).run(...v).changes),query:async<T>(s:string,...v:(string|number|null)[])=>sql.prepare(s).all(...v) as T[]};
 const db:GrantDatabase={async transaction(fn){sql.exec("BEGIN IMMEDIATE");try{const x=await fn(tx);sql.exec("COMMIT");return x;}catch(e){sql.exec("ROLLBACK");throw e;}}};
 await db.transaction(async t=>freezeRuntimeChargePolicy(t,{...policy,approvalDigest:await runtimeChargeApprovalDigest(t,"r")}));
 sql.exec("UPDATE AgentRun SET billingJobId='j',status='running',startedAt=2,attempt=1; INSERT INTO RuntimeFundingDecision VALUES('r','j','u','p','epoch','local_freeze','b','freeze',900,'fixture');");
 sql.prepare("INSERT INTO AgentExecutionGrant VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run('r','rev','u','p','a'.repeat(64),'{}','dispatch','lease','unknown','exec','instance','nonce',42,500,0,null);
 journal.exec("CREATE TABLE Journal(seq INTEGER PRIMARY KEY,body TEXT NOT NULL); CREATE TRIGGER Journal_no_update BEFORE UPDATE ON Journal BEGIN SELECT RAISE(ABORT,'immutable'); END; CREATE TRIGGER Journal_no_delete BEFORE DELETE ON Journal BEGIN SELECT RAISE(ABORT,'immutable'); END; CREATE TRIGGER Journal_no_replace BEFORE INSERT ON Journal WHEN EXISTS(SELECT 1 FROM Journal WHERE seq=NEW.seq) BEGIN SELECT RAISE(ABORT,'immutable'); END;");
 const keys=generateKeyPairSync("ed25519"),registry:CloseWitnessRegistry=new Map([["fixture",{pem:keys.publicKey.export({format:"pem",type:"spki"}).toString(),deploymentId:"fixture",signerId:"fixture",facts:CLOSE_FACTS,sourceId:"fixture-journal",sourceGeneration:"generation-1",notBeforeMs:0,notAfterMs:Number.MAX_SAFE_INTEGER,status:"active"}]]);
 const outcomeKeysPair=generateKeyPairSync("ed25519"),outcomeKeys:ExecutionOutcomeKeyRegistry=new Map([["outcome",{pem:outcomeKeysPair.publicKey.export({format:"pem",type:"spki"}).toString(),deploymentId:"fixture",signerId:"fixture",status:"active",notBeforeMs:0,notAfterMs:Number.MAX_SAFE_INTEGER}]]);
 const liveAuthority={closeWitnessKeys:registry,outcomeKeys};
 const authorities:FinancialCloseAuthorityReader={async readCurrent(tx){assert.equal(tx,fixedTx);return liveAuthority;}};
 const fixedTx=tx;
 const outcomeFingerprint=createHash("sha256").update(outcomeKeysPair.publicKey.export({type:"spki",format:"der"})).digest("hex");
 sql.prepare("INSERT INTO RuntimeExecutionOutcomeDispatchBinding VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run('r','rev','dispatch',1,'u','p','a'.repeat(64),'b'.repeat(64),'fixture','fixture','outcome',outcomeFingerprint,'exec','instance','nonce',42);
 const outcome=(terminalStatus:ExecutionOutcomePayload["terminalStatus"]="cancelled")=>{
   const p:ExecutionOutcomePayload={schemaVersion:1,alg:"Ed25519",deploymentId:"fixture",signerId:"fixture",kid:"outcome",runId:"r",revisionId:"rev",revision:1,userId:"u",projectId:"p",approvedContentDigest:"a".repeat(64),requestDigest:"b".repeat(64),dispatchId:"dispatch",executionId:"exec",instance:"instance",startNonce:"nonce",epoch:42,terminalStatus,cleanupSourceDigest:"c".repeat(64),meteringDigest:"d".repeat(64),seq:1,issuedAtMs:25};
   const input=executionOutcomeSigningInput(p),token=`${input.toString()}.${sign(null,input,outcomeKeysPair.privateKey).toString("base64url")}`;
   const record=authenticatedExecutionOutcome(verifyExecutionOutcomeReceipt(token,outcomeKeys,30));
   sql.prepare("INSERT INTO RuntimeExecutionOutcomeReceipt VALUES(?,?,?,?,?,?,?,?,?,?,?,?)").run('r','rev','dispatch',1,terminalStatus,25,token,record.payloadJson,record.payloadDigest,outcomeFingerprint,30,'signature_authenticated_v1');
 };
 const backing={async read(sourceId:string,generation:string,seq:number){assert.equal(sourceId,"fixture-journal");assert.equal(generation,"generation-1");const r=journal.prepare("SELECT body FROM Journal WHERE seq=?").get(seq);return r?JSON.parse(String(r.body)):null;}};
 const signed=async(sealDigest:string,fact:typeof CLOSE_FACTS[number],index:number,write=true)=>{const payload:CloseWitness={version:1,deploymentId:"fixture",kid:"fixture",signerId:"fixture",runId:"r",sealDigest,fact,sequence:index+1,sourceId:"fixture-journal",sourceGeneration:"generation-1",highWater:42,pending:0,unknown:0,futureWrites:"denied",cpuMillis:fact==="metering_final"?360000:0,modelMicrofen:fact==="metering_final"?90000000:0,issuedAtMs:20};const input=closeWitnessSigningInput(payload),token=`${input.toString()}.${sign(null,input,keys.privateKey).toString("base64url")}`;if(write)journal.prepare("INSERT INTO Journal VALUES(?,?)").run(index+1,JSON.stringify(payload));return {token,verified:()=>verifyCloseWitness(token,registry,backing,30)};};
 const all=async(withOutcome=true,model:ModelCloseInventoryAdapter=modelFixture,terminalStatus:ExecutionOutcomePayload["terminalStatus"]="cancelled")=>{const digest=await requestFinancialClose(db,"r",terminalStatus,10,model);const witnesses=[];for(const [i,f] of CLOSE_FACTS.entries()){const s=await signed(digest,f,i);const v=await s.verified();await recordFinancialCloseWitness(db,v,authorities);witnesses.push(v);}if(withOutcome)outcome(terminalStatus);return witnesses;};
 return {sql,other,tx,db,registry,backing,signed,all,outcome,outcomeKeys,authorities,liveAuthority,close(){sql.close();other.close();journal.close();rmSync(dir,{recursive:true,force:true});}};
}
test("full synthetic backed close: terminal grant CAS + evidence + existing intent; wallet untouched",async()=>{const f=await fixture();try{
 const witnesses=await f.all();const intent=await finalizeFinancialClose(f.db,"r",witnesses,prepareRuntimeClose,modelFixture,f.authorities);
 assert.equal(intent.actualFen,801);assert.equal(intent.mode,"settle");assert.equal(f.sql.prepare("SELECT state FROM AgentExecutionGrant").get()?.state,"terminal");
 assert.equal(f.sql.prepare("SELECT count(*) n FROM RuntimeFinancialGrantTransition").get()?.n,1);
 assert.deepEqual({...f.sql.prepare("SELECT * FROM UserWallet").get()},{userId:"u",frozenFen:900,balanceFen:100});
 const reverified=await loadVerifiedFinancialCloseWitnesses(f.db,"r",f.registry,f.backing,30);
 await f.db.transaction(tx=>validateFinancialCloseProof(tx,"r",reverified,modelFixture,f.authorities));
 assert.deepEqual(await finalizeFinancialClose(f.db,"r",reverified,prepareRuntimeClose,modelFixture,f.authorities),intent);
 }finally{f.close();}});
test("each missing fact and crashed finalizer roll back all terminal/proof/intent mutations",async()=>{for(const missing of CLOSE_FACTS){const f=await fixture();try{const w=await f.all();const omit=CLOSE_FACTS.indexOf(missing);await assert.rejects(finalizeFinancialClose(f.db,"r",w.filter((_,i)=>i!==omit),prepareRuntimeClose,modelFixture,f.authorities),/obligations_pending/);assert.equal(f.sql.prepare("SELECT state FROM AgentExecutionGrant").get()?.state,"unknown");assert.equal(f.sql.prepare("SELECT count(*) n FROM RuntimeFinancialCloseProof").get()?.n,0);assert.equal(f.sql.prepare("SELECT frozenFen FROM UserWallet").get()?.frozenFen,900);}finally{f.close();}}
 const f=await fixture();try{const w=await f.all();await assert.rejects(finalizeFinancialClose(f.db,"r",w,async()=>{throw Error("crash_after_CAS");},modelFixture,f.authorities),/crash_after_CAS/);assert.equal(f.sql.prepare("SELECT state FROM AgentExecutionGrant").get()?.state,"unknown");for(const table of ["RuntimeFinancialGrantTransition","RuntimeFinancialCloseProof","RuntimeBillingCloseEvidence","RuntimeBillingCloseIntent"])assert.equal(f.sql.prepare(`SELECT count(*) n FROM ${table}`).get()?.n,0);await finalizeFinancialClose(f.db,"r",w,prepareRuntimeClose,modelFixture,f.authorities);}finally{f.close();}});
test("two connections cannot admit after seal; immutable replace/rowid/DDL protections",async()=>{const f=await fixture();try{
 f.sql.exec("BEGIN IMMEDIATE");assert.throws(()=>f.other.exec("BEGIN IMMEDIATE"),/locked/);f.sql.exec("ROLLBACK");
 await f.all();assert.throws(()=>f.other.exec("UPDATE AgentExecutionGrant SET leaseUntil=999"),/financial_admission_sealed/);
 assert.throws(()=>f.other.exec("INSERT INTO AgentPlanRevision(id,runId,revision,status) VALUES('late','r',2,'approved')"),/financial_admission_sealed/);
 const rowid=f.sql.prepare("SELECT rowid FROM AgentPlanRevision").get()?.rowid;
 assert.throws(()=>f.other.prepare("INSERT OR REPLACE INTO AgentPlanRevision(rowid,id,runId,revision,status) VALUES(?,'replacement','other',1,'approved')").run(rowid!),/financial_admission_sealed/);
 assert.throws(()=>f.other.exec("INSERT OR REPLACE INTO AgentPlanRevision(id,runId,revision,status) VALUES('rev','other',1,'approved')"),/financial_admission_sealed/);
 f.other.exec("INSERT INTO AgentPlanRevision(id,runId,revision,status) VALUES('unsealed','other',1,'approved')");
 assert.throws(()=>f.other.exec("UPDATE OR REPLACE AgentPlanRevision SET id='rev' WHERE id='unsealed'"),/financial_admission_sealed/);
 for(const table of ["RuntimeFinancialCloseSeal","RuntimeFinancialCloseOutbox","RuntimeFinancialCloseWitness","RuntimeChargePolicy"]){assert.throws(()=>f.other.exec(`DELETE FROM ${table}`),/immutable/);assert.throws(()=>f.other.exec(`UPDATE ${table} SET runId=runId`),/immutable/);assert.throws(()=>f.other.exec(`INSERT OR REPLACE INTO ${table} SELECT * FROM ${table}`),/immutable/);assert.throws(()=>f.other.exec(`SELECT rowid FROM ${table}`),/no such column/);}
 f.sql.exec("DROP TRIGGER RuntimeFinancialCloseWitness_no_update");await assert.rejects(requestFinancialClose(f.db,"r","cancelled",10,modelFixture),/schema_not_ready/);
 }finally{f.close();}});
test("signature alone, fabricated brand, missing model adapter and production backing deny",async()=>{const f=await fixture();try{
 await assert.rejects(requestFinancialClose(f.db,"r","cancelled",10),/model_inventory_adapter_unavailable/);
 const digest=await requestFinancialClose(f.db,"r","cancelled",10,modelFixture),s=await f.signed(digest,"issuer_revoked",0,false);
 await assert.rejects(s.verified(),/untrusted/);await assert.rejects(verifyCloseWitness(s.token,f.registry,unavailableCloseBacking,30),/backing_unavailable/);
 await assert.rejects(recordFinancialCloseWitness(f.db,{}),/untrusted/);
 await assert.rejects(verifyCloseWitness(s.token.replace('bga-financial-close-witness-v1','bga-execution-outcome-v1'),f.registry,f.backing,30),/untrusted/);
 const revoked=new Map([...f.registry].map(([k,v])=>[k,{...v,status:"revoked" as const}]));await assert.rejects(verifyCloseWitness(s.token,revoked,f.backing,30),/untrusted/);
 }finally{f.close();}});
test("frozen tariff uses trusted CPU units, platform model cost never charged; overrun remains pending",()=>{
 assert.equal(actualCustomerCharge(policy,360000,90000000,900),801);
 assert.throws(()=>actualCustomerCharge(policy,100000000,0,900),/overrun/);
 assert.equal(readFileSync("prisma/sql/20261103_runtime_financial_close.sql","utf8").replace(/\r\n/g,"\n"),FINANCIAL_CLOSE_DDL.map(s=>s+";").join("\n")+"\n");
 assert.equal(stableCloseJson({b:1n,a:0}),'{"a":0,"b":1}');
});
test("close transaction wins admission race before inventory read and publishes seal only at commit",async()=>{const f=await fixture();try{
 const racingAdapter:ModelCloseInventoryAdapter={...modelFixture,async read(){assert.throws(()=>f.other.exec("INSERT INTO AgentPlanRevision(id,runId,revision,status) VALUES('race','r',2,'approved')"),/locked/);assert.equal(f.other.prepare("SELECT count(*) n FROM RuntimeFinancialCloseSeal").get()?.n,0);return modelFixture.read(f.tx,"r");}};
 await requestFinancialClose(f.db,"r","cancelled",10,racingAdapter);
 assert.throws(()=>f.other.exec("INSERT INTO AgentPlanRevision(id,runId,revision,status) VALUES('race','r',2,'approved')"),/financial_admission_sealed/);
 }finally{f.close();}});
test("recursive_triggers OFF cannot replace any seal/proof/policy through its digest alias",async()=>{const f=await fixture();try{
 const w=await f.all();await finalizeFinancialClose(f.db,"r",w,prepareRuntimeClose,modelFixture,f.authorities);
 f.other.exec("PRAGMA recursive_triggers=OFF");
 for(const [table,json,digest] of [["RuntimeFinancialCloseSeal","sealJson","sealDigest"],["RuntimeFinancialCloseProof","proofJson","proofDigest"],["RuntimeChargePolicy","policyJson","policyDigest"]]){
  assert.throws(()=>f.other.exec(`INSERT OR REPLACE INTO ${table}(runId,${json},${digest}) SELECT 'other',${json},${digest} FROM ${table} WHERE runId='r'`),/immutable/);
  assert.equal(f.other.prepare(`SELECT count(*) n FROM ${table} WHERE runId='r'`).get()?.n,1);
 }
 f.other.exec("CREATE UNIQUE INDEX hostile_alias ON RuntimeFinancialCloseSeal(sealJson)");
 await assert.rejects(requestFinancialClose(f.db,"r","cancelled",10,modelFixture),/extra_unique_index/);
 }finally{f.close();}});
test("cached witness brands cannot survive revocation or expiry while waiting for writer transaction",async()=>{for(const change of ["revoke","expire"]){const f=await fixture();try{
 const w=await f.all();
 const delayed:GrantDatabase={async transaction(fn){const key=f.registry.get("fixture")!;(f.registry as Map<string,typeof key>).set("fixture",{...key,...(change==="revoke"?{status:"revoked" as const}:{notAfterMs:Date.now()-1})});return f.db.transaction(fn);}};
 await assert.rejects(finalizeFinancialClose(delayed,"r",w,prepareRuntimeClose,modelFixture,f.authorities),/untrusted/);
 assert.equal(f.sql.prepare("SELECT state FROM AgentExecutionGrant").get()?.state,"unknown");assert.equal(f.sql.prepare("SELECT frozenFen FROM UserWallet").get()?.frozenFen,900);
 }finally{f.close();}}});
test("revocation during the final prepare await aborts all staged terminal and financial writes",async()=>{const f=await fixture();try{
 const w=await f.all();await assert.rejects(finalizeFinancialClose(f.db,'r',w,async(tx,runId,permit)=>{const intent=await Reflect.apply(prepareRuntimeClose,undefined,[tx,runId,permit]);const key=f.registry.get('fixture')!;(f.registry as Map<string,typeof key>).set('fixture',{...key,status:'revoked'});return intent;},modelFixture,f.authorities),/untrusted/);
 assert.equal(f.sql.prepare("SELECT state FROM AgentExecutionGrant").get()?.state,'unknown');assert.equal(f.sql.prepare("SELECT count(*) n FROM RuntimeBillingCloseIntent").get()?.n,0);
 }finally{f.close();}});
test("caller completion and even valid differently-bound terminal outcome cannot mint success",async()=>{for(const kind of ["missing","wrong_status"]){const f=await fixture();try{
 const w=await f.all(false);if(kind==="wrong_status")f.outcome("completed");
 await assert.rejects(finalizeFinancialClose(f.db,"r",w,prepareRuntimeClose,modelFixture,f.authorities),/terminal_outcome/);
 assert.equal(f.sql.prepare("SELECT status FROM AgentRun").get()?.status,"running");assert.equal(f.sql.prepare("SELECT count(*) n FROM RuntimeBillingCloseIntent").get()?.n,0);
 }finally{f.close();}}
 const f=await fixture();try{await requestFinancialClose(f.db,"r","completed",10,modelFixture);assert.equal(f.sql.prepare("SELECT status FROM AgentRun").get()?.status,"running");}finally{f.close();}});
test("late terminal EXEC observation is admitted without opening a new allocation",async()=>{const f=await fixture();try{
 f.sql.prepare("INSERT INTO A1ExecAdmission VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run('dispatch',1,'operation','tool:1','a'.repeat(64),'b'.repeat(64),'daemon','python','c'.repeat(64),100,1,100,'admitted',null);
 const w=await f.all();
 f.other.prepare("UPDATE A1ExecAdmission SET state='finished',responseDigest=? WHERE dispatchId='dispatch'").run('d'.repeat(64));
 assert.throws(()=>f.other.prepare("INSERT INTO A1ExecAdmission VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run('dispatch',2,'next','tool:2','a'.repeat(64),'b'.repeat(64),'daemon','python','c'.repeat(64),100,1,100,'admitted',null),/financial_admission_sealed/);
 await finalizeFinancialClose(f.db,"r",w,prepareRuntimeClose,modelFixture,f.authorities);
 }finally{f.close();}});
test("immutable dispatch binding retains older dispatch inventory and permanently fences it",async()=>{const f=await fixture();try{
 f.sql.exec("INSERT INTO RuntimeExecutionOutcomeDispatchBinding SELECT runId,revisionId,'historical',revision,userId,projectId,approvedContentDigest,requestDigest,deploymentId,signerId,kid,keyFingerprint,executionId,instance,startNonce,epoch FROM RuntimeExecutionOutcomeDispatchBinding WHERE dispatchId='dispatch'");
 f.sql.prepare("INSERT INTO A1EffectAdmission VALUES(?,?,?,?,?,?,?,?,?)").run('historical','docker_create','old-op','a'.repeat(64),'daemon',null,null,1,100);
 await requestFinancialClose(f.db,"r","cancelled",10,modelFixture);
 const seal=JSON.parse(String(f.sql.prepare("SELECT sealJson FROM RuntimeFinancialCloseSeal").get()?.sealJson));assert.match(seal.inventoryJson,/old-op/);
 assert.throws(()=>f.other.prepare("INSERT INTO A1EffectAdmission VALUES(?,?,?,?,?,?,?,?,?)").run('historical','docker_start','old-start','a'.repeat(64),'daemon','b'.repeat(64),null,1,100),/financial_admission_sealed/);
 }finally{f.close();}});
test("running legacy runs cannot backfill tariff and approved digest must match actual snapshot",async()=>{const f=await fixture();try{
 await assert.rejects(f.db.transaction(t=>freezeRuntimeChargePolicy(t,policy)),/too_late/);
 // A separate synthetic pre-funding run has no grant, funding decision or start.
 f.sql.exec("INSERT INTO AgentRun VALUES('new','u','p','plan','approving',NULL,NULL,NULL,0,NULL,NULL); INSERT INTO RuntimeExecutionProvenance VALUES('new','u','p','pristine'); INSERT INTO AgentPlanRevision VALUES('new-rev','new',1,'approved','{}','{}','input','u',1)");
 await assert.rejects(f.db.transaction(t=>freezeRuntimeChargePolicy(t,{...policy,runId:'new'})),/digest_mismatch/);
 await f.db.transaction(async t=>freezeRuntimeChargePolicy(t,{...policy,runId:'new',approvalDigest:await runtimeChargeApprovalDigest(t,'new')}));
 }finally{f.close();}});
test("synthetic versioned model adapter accepts authenticated late settled/null observation and preserves quarantine",async()=>{const f=await fixture();try{
 // This is a deliberately named synthetic schema, not the unfinished Node
 // model schema adapter. Its independent signed backing lives in a separate DB.
 f.sql.exec(`CREATE TABLE FixtureModelAllocation(runId TEXT,allocationId TEXT PRIMARY KEY);
 CREATE TABLE FixtureModelObservation(allocationId TEXT PRIMARY KEY,token TEXT);
 CREATE TABLE FixtureModelQuarantine(allocationId TEXT PRIMARY KEY,reason TEXT);
 CREATE TRIGGER FixtureModelAllocation_sealed BEFORE INSERT ON FixtureModelAllocation WHEN EXISTS(SELECT 1 FROM RuntimeFinancialCloseSeal WHERE runId=NEW.runId) BEGIN SELECT RAISE(ABORT,'fixture_allocation_sealed'); END;
 CREATE TRIGGER FixtureModelQuarantine_no_delete BEFORE DELETE ON FixtureModelQuarantine BEGIN SELECT RAISE(ABORT,'fixture_quarantine_immutable'); END;
 CREATE TRIGGER FixtureModelQuarantine_no_update BEFORE UPDATE ON FixtureModelQuarantine BEGIN SELECT RAISE(ABORT,'fixture_quarantine_immutable'); END;
 CREATE TRIGGER FixtureModelQuarantine_no_replace BEFORE INSERT ON FixtureModelQuarantine WHEN EXISTS(SELECT 1 FROM FixtureModelQuarantine WHERE allocationId=NEW.allocationId) BEGIN SELECT RAISE(ABORT,'fixture_quarantine_immutable'); END;
 INSERT INTO FixtureModelAllocation VALUES('r','allocation');`);
 const authority=new DatabaseSync(":memory:"),keys=generateKeyPairSync("ed25519");
 try{
 authority.exec("CREATE TABLE ClosedAllocation(allocationId TEXT PRIMARY KEY,body TEXT)");
 const body=JSON.stringify({domain:"synthetic-model-observation-v1",runId:"r",allocationId:"allocation",state:"settled",delivery:null,modelMicrofen:90000000});
 authority.prepare("INSERT INTO ClosedAllocation VALUES(?,?)").run('allocation',body);
 const token=`${Buffer.from(body).toString('base64url')}.${sign(null,Buffer.from(body),keys.privateKey).toString('base64url')}`;
 const adapter:ModelCloseInventoryAdapter={async read(tx,runId){return {schemaVersion:"synthetic-model-allocation-v1",allocations:await tx.query("SELECT allocationId FROM FixtureModelAllocation WHERE runId=? ORDER BY allocationId",runId)};},async validateObservations(tx,runId){
   const node=await tx.query<{allocationId:string}>("SELECT allocationId FROM FixtureModelAllocation WHERE runId=? ORDER BY allocationId",runId),external=authority.prepare("SELECT allocationId FROM ClosedAllocation ORDER BY allocationId").all();
   if(stableCloseJson(node)!==stableCloseJson(external))throw Error("fixture_dual_inventory_pending");
   for(const allocation of node){const rows=await tx.query<{token:string}>("SELECT token FROM FixtureModelObservation WHERE allocationId=?",allocation.allocationId);if(rows.length!==1)throw Error("fixture_observation_pending");
     const [b,s]=rows[0].token.split('.'),bytes=Buffer.from(b,'base64url');if(!verify(null,bytes,keys.publicKey,Buffer.from(s,'base64url')))throw Error("fixture_observation_untrusted");
     if(bytes.toString()!==authority.prepare("SELECT body FROM ClosedAllocation WHERE allocationId=?").get(allocation.allocationId)?.body)throw Error("fixture_backing_mismatch");
   }
 }};
 const w=await f.all(true,adapter);
 await assert.rejects(finalizeFinancialClose(f.db,"r",w,prepareRuntimeClose,adapter,f.authorities),/observation_pending/);
 f.other.prepare("INSERT INTO FixtureModelObservation VALUES(?,?)").run('allocation',token);
 f.other.exec("INSERT INTO FixtureModelQuarantine VALUES('allocation','controller_delivery_missing')");
 await finalizeFinancialClose(f.db,"r",w,prepareRuntimeClose,adapter,f.authorities);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM FixtureModelQuarantine").get()?.n,1);
 assert.throws(()=>f.other.exec("DELETE FROM FixtureModelQuarantine"),/immutable/);
 assert.throws(()=>f.other.exec("INSERT INTO FixtureModelAllocation VALUES('r','new')"),/sealed/);
 // Extra authoritative allocation cannot be hidden by the Node high-water.
 authority.prepare("INSERT INTO ClosedAllocation VALUES(?,?)").run('extra',body);
 await assert.rejects(f.db.transaction(tx=>validateFinancialCloseProof(tx,'r',w,adapter,f.authorities)),/dual_inventory_pending/);
 }finally{authority.close();}
 }finally{f.close();}});
test("replacing CURRENT registry object revokes old brands and old outcome snapshots",async()=>{for(const target of ['close','outcome'] as const){const f=await fixture();try{
 const w=await f.all();
 if(target==='close'){
   f.liveAuthority.closeWitnessKeys=new Map([...f.registry].map(([kid,key])=>[kid,{...key,status:'revoked' as const}]));
   assert.notEqual(f.liveAuthority.closeWitnessKeys,f.registry);
   const token=String(f.sql.prepare("SELECT token FROM RuntimeFinancialCloseWitness LIMIT 1").get()?.token);
   await verifyCloseWitness(token,f.registry,f.backing,30); // old snapshot still authenticates
   await assert.rejects(verifyCloseWitness(token,f.liveAuthority.closeWitnessKeys,f.backing,30),/untrusted/);
 }else{
   f.liveAuthority.outcomeKeys=new Map([...f.outcomeKeys].map(([kid,key])=>[kid,{...key,status:'revoked' as const}]));
   assert.notEqual(f.liveAuthority.outcomeKeys,f.outcomeKeys);
   const token=String(f.sql.prepare("SELECT rawToken FROM RuntimeExecutionOutcomeReceipt LIMIT 1").get()?.rawToken);
   verifyExecutionOutcomeReceipt(token,f.outcomeKeys,30);
   assert.throws(()=>verifyExecutionOutcomeReceipt(token,f.liveAuthority.outcomeKeys,30),/key_inactive/);
 }
 await assert.rejects(finalizeFinancialClose(f.db,'r',w,prepareRuntimeClose,modelFixture,f.authorities),/untrusted|key_inactive/);
 assert.equal(f.sql.prepare("SELECT state FROM AgentExecutionGrant").get()?.state,'unknown');assert.equal(f.sql.prepare("SELECT count(*) n FROM RuntimeBillingCloseIntent").get()?.n,0);
 }finally{f.close();}}});
test("permit consumption rereads replacement authority objects after final prepare awaits",async()=>{for(const target of ['close','outcome'] as const){const f=await fixture();try{
 const w=await f.all();
 await assert.rejects(finalizeFinancialClose(f.db,'r',w,async(tx,runId,permit)=>{
   const result=await Reflect.apply(prepareRuntimeClose,undefined,[tx,runId,permit]);
   if(target==='close')f.liveAuthority.closeWitnessKeys=new Map([...f.registry].map(([kid,key])=>[kid,{...key,status:'revoked' as const}]));
   else f.liveAuthority.outcomeKeys=new Map([...f.outcomeKeys].map(([kid,key])=>[kid,{...key,status:'revoked' as const}]));
   return result;
 },modelFixture,f.authorities),/untrusted|key_inactive/);
 assert.equal(f.sql.prepare("SELECT state FROM AgentExecutionGrant").get()?.state,'unknown');
 for(const table of ['RuntimeFinancialCloseProof','RuntimeFinancialGrantTransition','RuntimeBillingCloseIntent','RuntimeBillingCloseEvidence'])assert.equal(f.sql.prepare(`SELECT count(*) n FROM ${table}`).get()?.n,0);
 }finally{f.close();}}});
test("fresh clock is sampled AFTER awaited current-authority read crosses expiry",async()=>{for(const target of ['close','outcome'] as const){const f=await fixture();try{
 const w=await f.all(),expires=Date.now()+40;
 if(target==='close')f.liveAuthority.closeWitnessKeys=new Map([...f.registry].map(([kid,key])=>[kid,{...key,notAfterMs:expires}]));
 else f.liveAuthority.outcomeKeys=new Map([...f.outcomeKeys].map(([kid,key])=>[kid,{...key,notAfterMs:expires}]));
 const slowCurrent:FinancialCloseAuthorityReader={async readCurrent(tx){assert.equal(tx,f.tx);await new Promise(resolve=>setTimeout(resolve,65));return f.liveAuthority;}};
 await assert.rejects(finalizeFinancialClose(f.db,'r',w,prepareRuntimeClose,modelFixture,slowCurrent),/untrusted|key_window_invalid/);
 assert.ok(Date.now()>=expires);assert.equal(f.sql.prepare("SELECT frozenFen FROM UserWallet").get()?.frozenFen,900);
 }finally{f.close();}}});
test("started orphan/mismatched grant cannot borrow another dispatch's completed outcome",async()=>{for(const kind of ['missing','identity_mismatch'] as const){const f=await fixture();try{
 f.sql.exec("INSERT INTO AgentPlanRevision VALUES('rev2','r',2,'approved','{}','{}','input','u',2)");
 f.sql.prepare("INSERT INTO AgentExecutionGrant VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run('r','rev2','u','p','a'.repeat(64),'{}','orphan-dispatch','lease','unknown','orphan-exec','orphan-instance','orphan-nonce',43,500,0,null);
 if(kind==='identity_mismatch')f.sql.exec("INSERT INTO RuntimeExecutionOutcomeDispatchBinding SELECT runId,'rev2','orphan-dispatch',2,userId,projectId,approvedContentDigest,requestDigest,deploymentId,signerId,kid,keyFingerprint,'wrong-execution','orphan-instance','orphan-nonce',43 FROM RuntimeExecutionOutcomeDispatchBinding WHERE dispatchId='dispatch'");
 const w=await f.all(true,modelFixture,'completed');
 await assert.rejects(finalizeFinancialClose(f.db,'r',w,prepareRuntimeClose,modelFixture,f.authorities),/started_grant_binding_missing|started_grant_binding_mismatch/);
 assert.equal(f.sql.prepare("SELECT count(*) n FROM AgentExecutionGrant WHERE state='unknown'").get()?.n,2);
 assert.equal(f.sql.prepare("SELECT status FROM AgentRun").get()?.status,'running');assert.equal(f.sql.prepare("SELECT count(*) n FROM RuntimeBillingCloseIntent").get()?.n,0);
 }finally{f.close();}}});
test("an old registry Map is not a current-authority reader",async()=>{const f=await fixture();try{
 const w=await f.all();await assert.rejects(finalizeFinancialClose(f.db,'r',w,prepareRuntimeClose,modelFixture,f.registry as unknown as FinancialCloseAuthorityReader),/current_authority_unavailable/);
 }finally{f.close();}});
test("prestart failure independently proves failure but cannot exempt an orphan started grant",async()=>{for(const orphan of [false,true]){const f=await fixture();try{
 if(orphan){f.sql.exec("INSERT INTO AgentPlanRevision VALUES('rev2','r',2,'approved','{}','{}','input','u',2)");f.sql.prepare("INSERT INTO AgentExecutionGrant VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run('r','rev2','u','p','a'.repeat(64),'{}','orphan-dispatch','lease','unknown','orphan-exec','orphan-instance','orphan-nonce',43,500,0,null);}
 f.sql.exec("UPDATE AgentRun SET workerLeaseToken='worker',workerLeaseUntil=1000");
 await f.db.transaction(async tx=>{await sealPrestartFailure(tx,{runId:'r',userId:'u',projectId:'p',workerLeaseToken:'worker',fenceId:'f'.repeat(64)},()=>5);await tx.execute("UPDATE AgentRun SET status='failed' WHERE id='r'");});
 const w=await f.all(false,modelFixture,'failed');
 const validate=()=>f.db.transaction(tx=>validateFinancialCloseProof(tx,'r',w,modelFixture,f.authorities));
 if(orphan)await assert.rejects(validate(),/started_grant_binding_missing/);else await validate();
 assert.equal(f.sql.prepare("SELECT count(*) n FROM RuntimeBillingCloseIntent").get()?.n,0);
 }finally{f.close();}}});
