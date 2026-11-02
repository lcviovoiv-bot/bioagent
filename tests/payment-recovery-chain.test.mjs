import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { migrateControlOrders } from '../scripts/control-order-migration.mjs';
import { installPaymentInbox } from '../src/lib/payments/recovery-inbox.mjs';
import { quarantinePaymentCallback } from '../src/lib/payments/recovery-callback.mjs';
import { recoverControlReceipt } from '../src/lib/payments/recovery-worker.mjs';
import { persistVerifiedPaymentNotice } from '../src/lib/payments/recovery-runtime.mjs';

class PaymentError extends Error { constructor(message,status=400){super(message);this.status=status} }
function verifier(pair) {
 const pub=pair.publicKey.export({type:'spki',format:'pem'}).toString();
 const env={LIVE_PAYMENTS:'1',PAYMENT_SANDBOX:'0',WECHAT_PAY_APPID:'app',WECHAT_PAY_MCHID:'merchant',WECHAT_PAY_APIV3_KEY:'0123456789abcdef0123456789abcdef'};
 const imports={crypto,'@/lib/db':{prisma:{}},'@/lib/payments/control-order-readiness':{},'@/lib/billing/wallet':{},'@/lib/payments/orders':{PaymentError,sandboxPaymentsEnabled:()=>false},'@/lib/payments/live-cutover':{},'@/lib/payments/catalog':{isPaymentChannel:x=>['wechat','wecom','alipay'].includes(x),liveChannelConfigured:()=>true},'@/lib/payments/pem':{},'@/lib/payments/wechat-verify':{wechatSerialAllowlist:()=>[],wechatSerialKey:x=>x,wechatNotifyKeys:()=>[{id:'platform',pem:pub}],verifyWechatSignature:(pem,message,sig)=>crypto.verify('RSA-SHA256',Buffer.from(message),pem,Buffer.from(sig,'base64'))}};
 let source=stripTypeScriptTypes(readFileSync(new URL('../src/lib/payments/notify.ts',import.meta.url),'utf8'));
 source=source.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g,(_,binding,name)=>`const ${binding}=__imports[${JSON.stringify(name)}];`).replace(/export\s+(?=(?:async\s+)?function|class|const)/g,'').replace(/await import\("crypto"\)/g,'__imports.crypto');
 return vm.runInNewContext(source+';verifyPaymentNotify',{__imports:imports,process:{env},Buffer,Headers,Date,URLSearchParams,console});
}
function signed(pair,changes={}) {
 const trade={out_trade_no:'cpo_a',transaction_id:'txn',trade_state:'SUCCESS',appid:'app',mchid:'merchant',amount:{total:2000,currency:'CNY'},...changes};
 const nonce='123456789012',aad='transaction',cipher=crypto.createCipheriv('aes-256-gcm',Buffer.from('0123456789abcdef0123456789abcdef'),Buffer.from(nonce));cipher.setAAD(Buffer.from(aad));
 const ciphertext=Buffer.concat([cipher.update(JSON.stringify(trade)),cipher.final(),cipher.getAuthTag()]).toString('base64');
 const rawBody=JSON.stringify({resource:{nonce,associated_data:aad,ciphertext}}),timestamp='1700000000',hnonce='nonce';
 const sig=crypto.sign('RSA-SHA256',Buffer.from(`${timestamp}\n${hnonce}\n${rawBody}\n`),pair.privateKey).toString('base64');
 return {channel:'wechat',rawBody,headers:new Headers({'wechatpay-timestamp':timestamp,'wechatpay-nonce':hnonce,'wechatpay-signature':sig,'wechatpay-serial':'platform'})};
}
async function fixture(fn) {
 const dir=mkdtempSync(join(tmpdir(),'payment-recovery-chain-')),file=join(dir,'private.sqlite'),db=new DatabaseSync(file);db.exec('PRAGMA foreign_keys=ON');
 try {
  db.exec("CREATE TABLE PaymentOrder(id TEXT PRIMARY KEY NOT NULL,userId TEXT NOT NULL,channel TEXT NOT NULL,instrument TEXT NOT NULL DEFAULT 'default',amountFen INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',providerOrderId TEXT NOT NULL DEFAULT '',controlCreditStatus TEXT NOT NULL DEFAULT 'none',controlLedgerId TEXT NOT NULL DEFAULT '',controlCreditKey TEXT NOT NULL DEFAULT '')");
  migrateControlOrders(db);installPaymentInbox(db);
  db.exec("CREATE TABLE TestRestrictedEvidence (id TEXT PRIMARY KEY, rawBody TEXT NOT NULL)");
  db.prepare('INSERT INTO ControlPaymentOrder(id,protocolVersion,ledgerInstanceId,recipientUserId,recipientSubject,channel,instrument,amountFen,currency,quoteVersion,paymentMode,merchantAppId,merchantId,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('cpo_a',2,'instance','user','control:instance:user','wechat','checkout',2000,'CNY','CNY_TOPUP_V1','live','app','merchant','2026-11-02T00:00:00.000Z','2026-11-02T00:00:00.000Z');
  db.prepare("UPDATE ControlPaymentOrder SET providerOrderId=?,providerTxnKey=?,controlCreditKey=? WHERE id='cpo_a'").run('txn',JSON.stringify(['wechat','merchant','txn']),'payment:cpo_a');
  const pair=crypto.generateKeyPairSync('rsa',{modulusLength:2048}),verify=verifier(pair);
  let now=1000;
  const retainEvidence=async request=>{const reference=crypto.createHash('sha256').update(request.rawBody).digest('hex');db.prepare('INSERT OR IGNORE INTO TestRestrictedEvidence VALUES(?,?)').run(reference,request.rawBody);return {reference,keyVersion:'test-profile-v1'}};
  const ingest=async(req=signed(pair),op='notify')=>quarantinePaymentCallback({db,request:req,verify,retainEvidence,clock:()=>now,deadlineMs:10000,operationId:op});
  const expected={protocolVersion:2,ledgerInstanceId:'instance',recipientUserId:'user',recipientSubject:'control:instance:user',paymentKey:'payment:cpo_a',amountFen:2000,currency:'CNY',mode:'live',provider:'wechat',merchantId:'merchant',providerTransactionId:'txn'};
  const receipt={...expected,ledgerId:'ledger',writerEpoch:'epoch',createdAt:'2026-11-02T01:02:03.123456789Z'};
  const run=(caseId,lookup,opts={})=>recoverControlReceipt({db,caseId,operationId:opts.operationId||'recover',credential:opts.credential||'authorized',authorize:async(c,p)=>c==='authorized'&&p==='payments.recover'?{actor:'service:test'}:null,lookup,clock:()=>now,assertReady:()=>{},leaseMs:1000,maxAttempts:3,retryDelayMs:100,...opts});
  await fn({db,file,pair,verify,ingest,expected,receipt,run,advance:n=>{now=n}});
 } finally {db.close();rmSync(dir,{recursive:true,force:true})}
}
test('real signed encrypted notification to durable inbox and exact receipt finalization is idempotent',async()=>fixture(async f=>{
 const first=await f.ingest(),duplicate=await f.ingest(signed(f.pair),'duplicate');
 assert.equal(first.providerAcknowledged,false);assert.equal(duplicate.caseId,first.caseId);assert.equal(f.db.prepare('SELECT count(*) n FROM TestRestrictedEvidence').get().n,1);
 const fingerprint=crypto.createHash('sha256').update(f.pair.publicKey.export({type:'spki',format:'pem'}).toString()).digest('hex');
 assert.equal(f.db.prepare('SELECT keyVersion FROM PaymentNoticeInbox').get().keyVersion,`sha256:${fingerprint}`);
 let calls=0;const lookup=async input=>{calls++;assert.deepEqual(input,f.expected);return {found:true,receipt:f.receipt}};
 assert.equal((await f.run(first.caseId,lookup)).state,'completed');assert.equal(f.db.prepare("SELECT status FROM ControlPaymentOrder WHERE id='cpo_a'").get().status,'paid');
 assert.equal((await f.run(first.caseId,lookup)).replayed,true);
 await assert.rejects(()=>f.run(first.caseId,lookup,{operationId:'again'}),/not_available/);assert.equal(calls,1);
}));
test('invalid signature cannot retain evidence or create an inbox case',async()=>fixture(async f=>{
 const request=signed(f.pair);request.rawBody+=' ';
 await assert.rejects(()=>f.ingest(request));
 assert.equal(f.db.prepare('SELECT count(*) n FROM TestRestrictedEvidence').get().n,0);assert.equal(f.db.prepare('SELECT count(*) n FROM PaymentNoticeInbox').get().n,0);
}));
test('authorization, missing receipt and mismatched receipt do not credit',async()=>fixture(async f=>{
 const first=await f.ingest();let calls=0;
 await assert.rejects(()=>f.run(first.caseId,async()=>{calls++},{credential:'bad'}),/unauthorized/);assert.equal(calls,0);
 const result=await f.run(first.caseId,async()=>({found:false,receipt:null}));assert.equal(result.reason,'receipt_absent_manual_review');
 assert.equal(f.db.prepare('SELECT status FROM ControlPaymentOrder').get().status,'pending');
}));
test('mismatch and inconsistent lookup response do not finalize',async()=>{
 for(const response of [r=>({found:true,receipt:{...r,amountFen:2001}}),r=>({found:false,receipt:r})]) await fixture(async f=>{
  const first=await f.ingest();const result=await f.run(first.caseId,async()=>response(f.receipt));assert.equal(result.state,'dead_letter');assert.equal(f.db.prepare('SELECT status FROM ControlPaymentOrder').get().status,'pending');
 });
});
test('lost lookup response retries without changing claim and stale lease cannot finalize',async()=>fixture(async f=>{
 const first=await f.ingest();assert.equal((await f.run(first.caseId,async()=>{throw Error('timeout')})).state,'retry');
 assert.equal((await f.run(first.caseId,async()=>{throw Error('must not call lookup')})).replayed,true);
 f.advance(1125);const result=await f.run(first.caseId,async()=>({found:true,receipt:f.receipt}),{operationId:'recover2'});assert.equal(result.state,'completed');
 assert.equal(f.db.prepare('SELECT count(*) n FROM PaymentProviderClaim').get().n,1);
}));
test('expired lease and audit write failure cannot finalize a payment order',async()=>{
 await fixture(async f=>{
  const first=await f.ingest();await assert.rejects(()=>f.run(first.caseId,async()=>{f.advance(2000);return {found:true,receipt:f.receipt}}),/stale_lease/);
  assert.equal(f.db.prepare('SELECT status FROM ControlPaymentOrder').get().status,'pending');
 });
 await fixture(async f=>{
  const first=await f.ingest();f.db.exec("CREATE TRIGGER test_audit_failure BEFORE INSERT ON PaymentRecoveryAudit WHEN NEW.action='completed' BEGIN SELECT RAISE(ABORT,'test_audit_failure'); END");
  await assert.rejects(()=>f.run(first.caseId,async()=>({found:true,receipt:f.receipt})),/test_audit_failure/);
  assert.equal(f.db.prepare('SELECT status FROM ControlPaymentOrder').get().status,'pending');
  assert.equal(f.db.prepare('SELECT state FROM PaymentRecoveryCase').get().state,'leased');
  f.db.exec('DROP TRIGGER test_audit_failure');f.advance(2000);
  assert.equal((await f.run(first.caseId,async()=>({found:true,receipt:f.receipt}))).state,'completed');
 });
});
test('lease time is checked after acquiring the finalization transaction',async()=>fixture(async f=>{
 const first=await f.ingest();let begins=0;
 const delayed={prepare:(...args)=>f.db.prepare(...args),exec:sql=>{if(sql==='BEGIN IMMEDIATE' && ++begins===3) f.advance(2000);return f.db.exec(sql)}};
 await assert.rejects(()=>f.run(first.caseId,async()=>({found:true,receipt:f.receipt}),{db:delayed}),/stale_lease/);
 assert.equal(f.db.prepare('SELECT status FROM ControlPaymentOrder').get().status,'pending');
}));
test('retry is persisted when the release transaction waits beyond the requested retry time',async()=>fixture(async f=>{
 const first=await f.ingest();let begins=0;
 const delayed={prepare:(...args)=>f.db.prepare(...args),exec:sql=>{if(sql==='BEGIN IMMEDIATE' && ++begins===3) f.advance(1150);return f.db.exec(sql)}};
 const result=await f.run(first.caseId,async()=>{throw Error('timeout')},{db:delayed});
 assert.equal(result.state,'retry');
 const row=f.db.prepare('SELECT state,nextAttemptAt FROM PaymentRecoveryCase').get();assert.equal(row.state,'pending');assert.equal(row.nextAttemptAt,1150);
}));
test('permission or receipt lookup denial requires manual review',async()=>fixture(async f=>{
 const first=await f.ingest();const result=await f.run(first.caseId,async()=>{throw Object.assign(Error('denied'),{status:403})});
 assert.equal(result.reason,'lookup_denied_or_conflict');assert.equal(f.db.prepare('SELECT status FROM ControlPaymentOrder').get().status,'pending');
}));
test('operation ID is permanently bound to one case and authenticated actor',async()=>fixture(async f=>{
 const first=await f.ingest(),second=await f.ingest(signed(f.pair,{out_trade_no:'cpo_b',transaction_id:'txn-b'}),'notify-b');
 assert.equal((await f.run(first.caseId,async()=>({found:false,receipt:null}))).state,'dead_letter');
 await assert.rejects(()=>f.run(second.caseId,async()=>({found:false,receipt:null})),/operation_conflict/);
 await assert.rejects(()=>f.run(first.caseId,async()=>({found:false,receipt:null}),{authorize:async()=>({actor:'other-service'})}),/operation_conflict/);
}));
test('deadline exhaustion replays the same operation result without lookup',async()=>fixture(async f=>{
 const first=await f.ingest();f.advance(11000);let calls=0;
 const lookup=async()=>{calls++;throw Error('must not query')};
 assert.equal((await f.run(first.caseId,lookup)).reason,'retry_exhausted');
 assert.equal((await f.run(first.caseId,lookup)).replayed,true);assert.equal(calls,0);
}));
test('verified real signature persists encrypted evidence and inbox atomically in the Prisma database',async()=>fixture(async f=>{
 const req=signed(f.pair),verified=await f.verify(req),key=crypto.randomBytes(32),env={PAYMENT_RECOVERY_DB_PATH:f.file,PAYMENT_EVIDENCE_KEY_ID:'key-2026',PAYMENT_EVIDENCE_KEY_BASE64:key.toString('base64')};
 const prisma={$queryRawUnsafe:async()=>[{name:'main',file:f.file}]};
 const result=await persistVerifiedPaymentNotice({prisma,verified,rawBody:req.rawBody,headers:req.headers,env,clock:()=>1000});
 const row=f.db.prepare('SELECT * FROM PaymentEncryptedEvidence').get();
 assert.equal(f.db.prepare('SELECT caseId FROM PaymentEvidenceLink').get().caseId,result.caseId);
 assert.equal(Buffer.from(row.ciphertext).includes(Buffer.from(req.rawBody)),false);
 const dec=crypto.createDecipheriv('aes-256-gcm',key,row.nonce);dec.setAAD(Buffer.from(`payment-evidence-v1:${row.keyId}:${row.id}:${row.channel}`));dec.setAuthTag(row.tag);
 const evidence=JSON.parse(Buffer.concat([dec.update(row.ciphertext),dec.final()]).toString());assert.equal(evidence.rawBody,req.rawBody);assert.equal(evidence.headers['wechatpay-signature'],req.headers.get('wechatpay-signature'));
 assert.throws(()=>f.db.exec('DELETE FROM PaymentEncryptedEvidence'),/immutable/);
 assert.equal((await persistVerifiedPaymentNotice({prisma,verified,rawBody:req.rawBody,headers:req.headers,env,clock:()=>1001})).duplicate,true);
 const changedHeaders=new Headers(req.headers);changedHeaders.set('content-type','application/json; replay=1');
 const reverified=await f.verify({...req,headers:changedHeaders});
 assert.equal((await persistVerifiedPaymentNotice({prisma,verified:reverified,rawBody:req.rawBody,headers:changedHeaders,env,clock:()=>1001})).duplicate,true);
 await assert.rejects(()=>persistVerifiedPaymentNotice({prisma,verified:{...verified,amountFen:0},rawBody:req.rawBody+' ',headers:req.headers,env,clock:()=>1001}),/invalid_verified_notice/);
 assert.equal(f.db.prepare('SELECT count(*) n FROM PaymentEncryptedEvidence').get().n,1);
 assert.equal(f.db.prepare('SELECT count(*) n FROM PaymentEvidenceLink').get().n,1);
 await assert.rejects(()=>persistVerifiedPaymentNotice({prisma,verified,rawBody:req.rawBody,headers:req.headers,env:{...env,PAYMENT_EVIDENCE_KEY_BASE64:crypto.randomBytes(32).toString('base64')},clock:()=>1001}),/key_id_conflict/);
 f.db.exec("CREATE TRIGGER test_link_fail BEFORE INSERT ON PaymentEvidenceLink BEGIN SELECT RAISE(IGNORE); END");
 await assert.rejects(()=>persistVerifiedPaymentNotice({prisma,verified,rawBody:req.rawBody,headers:req.headers,env,clock:()=>1001}),/schema_not_ready/);
 await assert.rejects(()=>persistVerifiedPaymentNotice({prisma:{$queryRawUnsafe:async()=>[{name:'main',file:join(tmpdir(),'missing')}]},verified,rawBody:req.rawBody,headers:req.headers,env}),/ENOENT|mismatch/);
}));
test('actual callback handler verifies signed body and persists encrypted evidence without acknowledging',async()=>fixture(async f=>{
 const key=crypto.randomBytes(32),env={PAYMENT_RECOVERY_DB_PATH:f.file,PAYMENT_EVIDENCE_KEY_ID:'key-route',PAYMENT_EVIDENCE_KEY_BASE64:key.toString('base64')};
 const prisma={$queryRawUnsafe:async()=>[{name:'main',file:f.file}]};
 class NextResponse {constructor(body,opts){this.body=body;this.status=opts?.status??200}static json(body,opts){return new NextResponse(body,opts)}}
 const imports={'next/server':{NextResponse},'@/lib/db':{prisma},'@/lib/control/billing':{ControlCallError:class extends Error{}},'@/lib/payments/catalog':{isPaymentChannel:x=>x==='wechat'},'@/lib/payments/control-subject-runtime':{creditVerifiedControlSubject:()=>{throw Error('must not credit')}},'@/lib/payments/control-subject-callback':{ControlSubjectPaymentError:class extends Error{}},'@/lib/payments/orders':{PaymentError},'@/lib/payments/notify':{verifyPaymentNotify:f.verify,creditVerifiedNotify:()=>{throw Error('must not credit')},notifySuccessBody:()=>{throw Error('must not acknowledge')}},'@/lib/payments/recovery-runtime.mjs':{persistVerifiedPaymentNotice:args=>persistVerifiedPaymentNotice({...args,env,clock:()=>1000})}};
 let source=stripTypeScriptTypes(readFileSync(new URL('../src/app/api/payments/notify/[channel]/route.ts',import.meta.url),'utf8'));
 source=source.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g,(_,binding,name)=>`const ${binding}=__imports[${JSON.stringify(name)}];`).replace('await import("@/lib/payments/recovery-runtime.mjs")','__imports["@/lib/payments/recovery-runtime.mjs"]').replace(/export\s+(?=(?:async\s+)?function|const)/g,'');
 const {POST}=vm.runInNewContext(source+';({POST})',{__imports:imports,Buffer,TextDecoder,NextResponse,Error});
 const notice=signed(f.pair),request=new Request('http://fixture.invalid/api/payments/notify/wechat',{method:'POST',headers:notice.headers,body:notice.rawBody});
 const result=await POST(request,{params:Promise.resolve({channel:'wechat'})});assert.equal(result.status,503);assert.equal(result.body.error,'payment_processing_pending');
 assert.equal(f.db.prepare('SELECT count(*) n FROM PaymentEncryptedEvidence').get().n,1);assert.equal(f.db.prepare('SELECT count(*) n FROM PaymentNoticeInbox').get().n,1);
}));
