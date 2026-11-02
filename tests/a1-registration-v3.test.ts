import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { approvedContentDigest, approvedContentJson } from "../src/lib/agent/runtime/a1-approved-content";
import { readRegistrationRevocation, assertRegistrationNotRevoked, signRegistrationReceiptV3, verifyGuardianRegistrationReceiptV3, signRegistrationReceipt, verifyRegistrationReceipt, type RegistrationReceiptPayloadV3 } from "../src/lib/agent/runtime/a1-model-registration";
import { loadPersistedRegistrationContentBinding } from "../src/lib/agent/runtime/a1-registration-persisted-binding";
import type { GrantDatabase } from "../src/lib/agent/runtime/a1-execution-grant-store";
const vector = JSON.parse(readFileSync(new URL('./approved-content-vector.json',import.meta.url),'utf8'));
const secret='s'.repeat(40);
const p: RegistrationReceiptPayloadV3={schemaVersion:3,runId:vector.manifest.runId,revisionId:vector.manifest.revisionId,
 policyHash:vector.manifest.modelPolicyDigest,model:'model',configVersion:1,issuedAt:'2020-01-01T00:00:00.000Z',validUntil:'2099-01-01T00:00:00.000Z',receiptId:'receipt',
 keyId:'key',provider:'provider',region:'region',locked:true,organizationId:'org',credentialScope:'scope',inputHash:vector.manifest.inputHash,approvedContentDigest:vector.digest};
const verify=(token:string,b=p,keys:any=null)=>verifyGuardianRegistrationReceiptV3(token,b,keys,secret);
const raw=(json:string)=>{const body=Buffer.from(json).toString('base64url');return body+'.'+createHmac('sha256',secret).update(body).digest('base64url');};
test('v3 uses the unchanged shared cross-language manifest bytes and separate digest',()=>{
 assert.equal(approvedContentJson(vector.manifest),vector.canonical);assert.equal(approvedContentDigest(vector.manifest),vector.digest);
 assert.notEqual(p.inputHash,p.approvedContentDigest);assert.deepEqual(verify(signRegistrationReceiptV3(p,secret)),p);
 assert.equal(signRegistrationReceiptV3(Object.fromEntries(Object.entries(p).reverse()) as any,secret),signRegistrationReceiptV3(p,secret));
});
test('rejects independently signed cross-binding replays including amount and swapped digests',()=>{
 const token=signRegistrationReceiptV3(p,secret);
 for(const k of ['runId','revisionId','policyHash','model','configVersion','provider','region','organizationId','credentialScope','inputHash','approvedContentDigest'] as const)
  assert.throws(()=>verify(token,{...p,[k]:k==='configVersion'?2:k.includes('Hash')||k.includes('Digest')?'b'.repeat(64):'other'}));
 assert.throws(()=>verify(signRegistrationReceiptV3({...p,inputHash:p.approvedContentDigest,approvedContentDigest:p.inputHash},secret)));
 assert.throws(()=>verify(signRegistrationReceiptV3({...p,approvedContentDigest:createHash('sha256').update(vector.canonical).digest('hex')},secret)));
 const changedBudget=approvedContentDigest({...vector.manifest,budgetDigest:'b'.repeat(64)});
 assert.throws(()=>verify(token,{...p,approvedContentDigest:changedBudget}));
});
test('rejects signature tampering, alternate JSON, duplicate/extra/missing fields and legacy schema',()=>{
 const token=signRegistrationReceiptV3(p,secret);const [body,sig]=token.split('.');
 for(const k of ['inputHash','approvedContentDigest']) {const changed={...JSON.parse(Buffer.from(body,'base64url').toString()),[k]:'b'.repeat(64)};assert.throws(()=>verify(Buffer.from(JSON.stringify(changed)).toString('base64url')+'.'+sig));}
 const json=Buffer.from(body,'base64url').toString();
 for(const x of [' '+json, JSON.stringify(Object.fromEntries(Object.entries(p).reverse())),json.replace('{','{"schemaVersion":3,'),json.replace('{','{"extra":1,')]) assert.throws(()=>verify(raw(x)));
 assert.throws(()=>verify(body+'=.'+sig));
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';const alias=sig.slice(0,-1)+alphabet[alphabet.indexOf(sig.at(-1)!)+1]; assert.throws(()=>verify(body+'.'+alias));
 const {inputHash,approvedContentDigest,...rest}=p;
 const v2={...rest,schemaVersion:2} as any;const v1={schemaVersion:1,runId:p.runId,revisionId:p.revisionId,policyHash:p.policyHash,model:p.model,configVersion:p.configVersion,issuedAt:p.issuedAt,validUntil:p.validUntil,receiptId:p.receiptId} as any;
 for(const old of [v1,v2]) {const t=signRegistrationReceipt(old,secret);assert.doesNotThrow(()=>verifyRegistrationReceipt(t,p,secret));assert.throws(()=>verify(t));}
 assert.throws(()=>verify(raw(JSON.stringify({...rest,schemaVersion:3}))));
});
test('rotation unknown/retired keys cannot fall back and valid rotated key works',()=>{
 const token=signRegistrationReceiptV3(p,secret);
 assert.doesNotThrow(()=>verify(token,p,new Map([['key',{secret}]])));
 assert.throws(()=>verify(token,p,new Map([['other',{secret}]])));
 assert.throws(()=>verify(token,p,new Map([['key',{secret,retiredAt:new Date(0)}]])));
 assert.throws(()=>verify(token,p,new Map([['key',{secret:'x'.repeat(40)}]])));
 assert.throws(()=>verify(token,p,new Map([['key',{secret:'short'}]])));
});
test('strict timestamp and object shapes',()=>{
 for(const changed of [{validUntil:'2099-02-30T00:00:00.000Z'},{issuedAt:'2098-01-01T00:00:00.000Z'},{locked:false},{inputHash:p.inputHash.toUpperCase()}])assert.throws(()=>verify(raw(JSON.stringify({...p,...changed}))));
 const getter={...p};Object.defineProperty(getter,'inputHash',{get(){throw new Error('getter');},enumerable:true});assert.throws(()=>signRegistrationReceiptV3(getter,secret),/receipt_invalid/);
});
test('persisted snapshot derives both hashes and verifies model-policy authority',async()=>{
 const identity={runId:p.runId,revisionId:p.revisionId,userId:vector.manifest.userId,projectId:vector.manifest.projectId};
 const binding={...identity,revision:vector.manifest.revision,inputHash:p.inputHash};
 const policy={enabled:true,model:'model',rateVersion:'rate',rateSource:'source',inputMicrofenPerMillion:1,outputMicrofenPerMillion:1,promptValidatorId:'validator',contextSource:'source',validUntil:p.validUntil,maxCostMicrofen:10,maxRequests:1,maxPromptTokens:1,maxCompletionTokens:1};
 const policyJson=JSON.stringify({schemaVersion:1,payer:'platform',...binding,configNamespace:'model-routing',configKey:'a1-platform-model-policy',configVersion:1,configHash:'a'.repeat(64),policy});
 const approval={...binding,configVersion:1,configHash:'a'.repeat(64),policyJson,policyHash:createHash('sha256').update(policyJson).digest('hex')};
 const manifest={...vector.manifest,modelPolicyDigest:approval.policyHash};
 const grant={...identity,manifestJson:approvedContentJson(manifest),approvedContentDigest:approvedContentDigest(manifest)};
 const {DatabaseSync}=createRequire(import.meta.url)('node:sqlite');const sqlite=new DatabaseSync(':memory:');
 for(const [table,row] of [['AgentExecutionGrant',grant],['AgentModelApproval',approval]] as const) {
   sqlite.exec(`CREATE TABLE ${table} (${Object.keys(row).map(k=>`${k} ${typeof row[k as keyof typeof row]==='number'?'INTEGER':'TEXT'}`).join(',')})`);
 }
 const db:GrantDatabase={transaction:async fn=>{
   // Persist each mutation before reading through the real SQLite adapter.
   for(const [table,row] of [['AgentExecutionGrant',grant],['AgentModelApproval',approval]] as const) {
     sqlite.exec(`DELETE FROM ${table}`);sqlite.prepare(`INSERT INTO ${table} VALUES (${Object.keys(row).map(()=>'?').join(',')})`).run(...Object.values(row));
   }
   sqlite.exec('BEGIN');try{const result=await fn({execute:async(sql,...v)=>Number(sqlite.prepare(sql).run(...v).changes),query:async<T>(sql:string,...v:any[])=>sqlite.prepare(sql).all(...v) as T[]});sqlite.exec('COMMIT');return result;}catch(e){sqlite.exec('ROLLBACK');throw e;}
 }};
 const got=await loadPersistedRegistrationContentBinding(db,identity);
 assert.equal(got.inputHash,p.inputHash);assert.equal(got.approvedContentDigest,grant.approvedContentDigest);assert.equal(got.policyValidUntil,p.validUntil);assert.equal('provider' in got,false);
 const original=grant.manifestJson;grant.manifestJson=' '+original;await assert.rejects(loadPersistedRegistrationContentBinding(db,identity));grant.manifestJson=original;
 grant.approvedContentDigest=p.inputHash;await assert.rejects(loadPersistedRegistrationContentBinding(db,identity));grant.approvedContentDigest=approvedContentDigest(manifest);
 approval.policyHash='b'.repeat(64);await assert.rejects(loadPersistedRegistrationContentBinding(db,identity));sqlite.close();
});



test('v3 receipt IDs cannot evade trimmed static revocation IDs',async()=>{
 for(const receiptId of [' receipt','receipt ','   ']) {
   assert.throws(()=>signRegistrationReceiptV3({...p,receiptId},secret));
   assert.throws(()=>verify(raw(JSON.stringify({...p,receiptId}))));
 }
 const payload=verify(signRegistrationReceiptV3(p,secret));
 const revocation=readRegistrationRevocation({BIOGENIUS_A1_MODEL_REGISTRATION_REVOKED_IDS:' receipt '});
 assert.ok(revocation);await assert.rejects(assertRegistrationNotRevoked(payload,revocation),/receipt_revoked/);
});
