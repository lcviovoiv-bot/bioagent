import { installPrestartFenceFixture } from "./fixtures/prestart-fence-setup";
import { CLOSING_SEAL_DDL,CLOSING_SEAL_TRIGGERS } from "../src/lib/agent/runtime/a1-closing-seal-schema";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PrismaClient } from "@prisma/client";
import { ExecutionGrantStore, prismaGrantDatabase } from "../src/lib/agent/runtime/a1-execution-grant-store";
import { EXECUTION_GRANT_SQLITE_DDL, assertGrantSchemaReady } from "../src/lib/agent/runtime/a1-execution-grant-schema";
import { OUTCOME_DISPATCH_DDL, OUTCOME_RECEIPT_DDL, OUTCOME_TRIGGERS, ExecutionOutcomeStore, assertExecutionOutcomeSchemaReady } from "../src/lib/agent/runtime/runtime-execution-outcome-store";
import { executionOutcomeSigningInput, verifyExecutionOutcomeReceipt, type ExecutionOutcomePayload } from "../src/lib/agent/runtime/a1-execution-outcome-receipt";
import { approvedContentJson, approvedContentDigest, type ApprovedContent } from "../src/lib/agent/runtime/a1-approved-content";
import { RUNTIME_PRINCIPAL_DDL, EXECUTION_TICKET_KEY_DDL, readActiveExecutionTicketKeys } from "../src/lib/agent/runtime/a1-runtime-principal";

type Value=string|number|bigint|null;
interface Sqlite {exec(sql:string):void;close():void;prepare(sql:string):{run(...values:Value[]):unknown;get(...values:Value[]):Record<string,Value>|undefined}}
const {DatabaseSync}=createRequire(import.meta.url)("node:sqlite") as {DatabaseSync:new(path:string)=>Sqlite};
const hash="a".repeat(64),key=generateKeyPairSync("ed25519");
const pem=key.publicKey.export({type:"spki",format:"pem"}).toString(),fingerprint=createHash("sha256").update(key.publicKey.export({type:"spki",format:"der"})).digest("hex");
const legacyGrant=EXECUTION_GRANT_SQLITE_DDL.replace("epoch BIGINT CHECK(epoch IS NULL OR (typeof(epoch)='integer' AND epoch BETWEEN 1 AND 9007199254740991))","epoch INTEGER").replace("leaseUntil BIGINT CHECK(leaseUntil IS NULL OR (typeof(leaseUntil)='integer' AND leaseUntil BETWEEN 0 AND 9007199254740991))","leaseUntil BIGINT");
function fixture(value:number,options:{legacyGrant?:boolean;legacyOutcome?:boolean}={}){
 const dir=mkdtempSync(join(tmpdir(),"bioagent-safe53-prisma-")),path=join(dir,"owned.sqlite"),db=new DatabaseSync(path);
 const now=value===Number.MAX_SAFE_INTEGER?value-10:Date.now();
 db.exec(`CREATE TABLE AgentRun(id TEXT PRIMARY KEY,userId TEXT,projectId TEXT,status TEXT,approvedPlanRevisionId TEXT,cancelRequestedAt INTEGER,workerLeaseToken TEXT,workerLeaseUntil BIGINT);
 CREATE TABLE AgentPlanRevision(id TEXT PRIMARY KEY,runId TEXT,status TEXT,approvedByUserId TEXT,approvedAt INTEGER,planJson TEXT,budgetJson TEXT,inputHash TEXT,revision BIGINT);`);
 db.exec(options.legacyGrant?legacyGrant:EXECUTION_GRANT_SQLITE_DDL);db.exec(CLOSING_SEAL_DDL);for(const sql of CLOSING_SEAL_TRIGGERS)db.exec(sql);
 db.exec(options.legacyOutcome?OUTCOME_DISPATCH_DDL.replaceAll(" BIGINT "," INTEGER "):OUTCOME_DISPATCH_DDL);
 db.exec(options.legacyOutcome?OUTCOME_RECEIPT_DDL.replaceAll(" BIGINT "," INTEGER "):OUTCOME_RECEIPT_DDL);for(const ddl of OUTCOME_TRIGGERS)db.exec(ddl);
 installPrestartFenceFixture(db);
 const binding={runId:"run",revisionId:"revision",userId:"user",projectId:"project"},holder={executionId:"execution",instance:"instance",startNonce:"nonce",epoch:value};
 const manifest:ApprovedContent={schema:1,...binding,revision:value,inputHash:hash,planDigest:hash,budgetDigest:hash,modelPolicyDigest:hash,executionPolicyDigest:hash,imageDigest:`sha256:${hash}`,inputs:[],outputs:[]};
 const digest=approvedContentDigest(manifest),nodeLeaseHash=createHash("sha256").update("node-lease").digest("hex");
 db.prepare("INSERT INTO AgentRun VALUES(?,?,?,?,?,NULL,?,?)").run(binding.runId,binding.userId,binding.projectId,"running",binding.revisionId,"node-lease",now+5);
 db.prepare("INSERT INTO AgentPlanRevision VALUES(?,?,?,?,?,?,?,?,?)").run(binding.revisionId,binding.runId,"approved",binding.userId,1,"{}","{}",hash,value);
 db.prepare("INSERT INTO AgentExecutionGrant VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(binding.runId,binding.revisionId,binding.userId,binding.projectId,digest,approvedContentJson(manifest),"dispatch",nodeLeaseHash,"claimed",holder.executionId,holder.instance,holder.startNonce,holder.epoch,now+5,0,null);
 db.prepare("INSERT INTO RuntimeExecutionOutcomeDispatchBinding VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(binding.runId,binding.revisionId,"dispatch",value,binding.userId,binding.projectId,digest,hash,"deployment","signer","outcome-key",fingerprint,holder.executionId,holder.instance,holder.startNonce,value);
 const client=new PrismaClient({datasources:{db:{url:`file:${path.replaceAll("\\","/")}`}}}),database=prismaGrantDatabase(client);
 const registry=new Map([["outcome-key",{pem,deploymentId:"deployment",signerId:"signer",status:"active" as const,notBeforeMs:0,notAfterMs:Number.MAX_SAFE_INTEGER}]]);
 const payload:ExecutionOutcomePayload={schemaVersion:1,alg:"Ed25519",deploymentId:"deployment",signerId:"signer",kid:"outcome-key",...binding,revision:value,approvedContentDigest:digest,requestDigest:hash,dispatchId:"dispatch",...holder,terminalStatus:"completed",cleanupSourceDigest:hash,meteringDigest:hash,seq:value-1,issuedAtMs:now};
 const verify=(p:ExecutionOutcomePayload)=>{const input=executionOutcomeSigningInput(p);return verifyExecutionOutcomeReceipt(`${input.toString()}.${sign(null,input,key.privateKey).toString("base64url")}`,registry,now+1);};
 return {db,client,database,now,binding,holder,manifest,payload,verify,store:new ExecutionOutcomeStore(database,registry,()=>now+1),close:async()=>{await client.$disconnect();db.close();rmSync(dir,{recursive:true});}};
}

for(const boundary of [2147483647,2147483648,Number.MAX_SAFE_INTEGER]){
 test(`real Prisma preserves safe53 ${boundary} across grant decode, current-ms outcome second append and replay`,async()=>{
 const f=fixture(boundary);try{
 const store=new ExecutionGrantStore(f.database,async()=>f.manifest,()=>f.now);
 const replay=await store.claim(f.binding,f.holder,"dispatch",f.payload.approvedContentDigest,1);
 assert.equal(replay.action,"reconcile");assert.equal(replay.grant.epoch,boundary);assert.equal(replay.grant.leaseUntil,f.now+5);
 const first=f.verify(f.payload),second=f.verify({...f.payload,seq:boundary,issuedAtMs:f.now+1});
 assert.equal((await f.store.append(first)).inserted,true);assert.equal((await f.store.append(second)).inserted,true);assert.equal((await f.store.append(first)).inserted,false);
 const rows=await f.client.$queryRawUnsafe<Array<{seq:bigint;issuedAtMs:bigint;verifiedAtMs:bigint}>>("SELECT * FROM RuntimeExecutionOutcomeReceipt ORDER BY seq");
 assert.equal(rows.length,2);assert.equal(rows[1].seq,BigInt(boundary));assert.equal(rows[1].issuedAtMs,BigInt(f.now+1));assert.equal(rows[1].verifiedAtMs,BigInt(f.now+1));
 const dispatch=await f.client.$queryRawUnsafe<Array<{revision:bigint;epoch:bigint}>>("SELECT * FROM RuntimeExecutionOutcomeDispatchBinding");assert.equal(dispatch[0].revision,BigInt(boundary));assert.equal(dispatch[0].epoch,BigInt(boundary));
 }finally{await f.close();}
 });
}

test("safe53 CHECK constraints reject noninteger and out-of-range grant values without coercion",async()=>{
 const f=fixture(2147483648);try{
 for(const field of ["epoch","leaseUntil"]){for(const invalid of ["1.5","9007199254740992","-1"]){assert.throws(()=>f.db.exec(`UPDATE AgentExecutionGrant SET ${field}=${invalid}`),/CHECK constraint failed/);}}
 const before=await f.client.$queryRawUnsafe<Array<{epoch:bigint}>>("SELECT epoch FROM AgentExecutionGrant");assert.equal(before[0].epoch,2147483648n);
 assert.throws(()=>f.verify({...f.payload,seq:Number.MAX_SAFE_INTEGER+1}),/payload_invalid/);
 }finally{await f.close();}
});

test("legacy INTEGER schemas refuse readiness without rebuilding or modifying existing rows",async()=>{
 for(const kind of ["grant","outcome"]){const f=fixture(10,{legacyGrant:kind==="grant",legacyOutcome:kind==="outcome"});try{
 await assert.rejects(f.database.transaction(tx=>kind==="grant"?assertGrantSchemaReady(tx):assertExecutionOutcomeSchemaReady(tx)),/schema_not_ready/);
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM AgentExecutionGrant").get()!.n,1);assert.equal(f.db.prepare("SELECT count(*) AS n FROM RuntimeExecutionOutcomeDispatchBinding").get()!.n,1);
 assert.equal(f.db.prepare("SELECT count(*) AS n FROM RuntimeExecutionOutcomeReceipt").get()!.n,0);
 }finally{await f.close();}}
});

test("real Prisma public ticket-key registry retains epoch milliseconds beyond int32 through MAX_SAFE_INTEGER",async()=>{
 const f=fixture(2147483648);try{
 f.db.exec(RUNTIME_PRINCIPAL_DDL);f.db.exec(EXECUTION_TICKET_KEY_DDL);
 const control=generateKeyPairSync("ec",{namedCurve:"prime256v1"}),pub=control.publicKey.export({type:"spki",format:"pem"}).toString();
 f.db.prepare("INSERT INTO A1ExecutionTicketKey VALUES(?,?,?,?,?,?,?)").run("control",pub,"issuer","audience","active",2147483648,Number.MAX_SAFE_INTEGER);
 const keys=await f.database.transaction(tx=>readActiveExecutionTicketKeys(tx,Date.now()));assert.equal(keys.length,1);assert.equal(keys[0].notBeforeMs,2147483648);assert.equal(keys[0].notAfterMs,Number.MAX_SAFE_INTEGER);
 }finally{await f.close();}
});
