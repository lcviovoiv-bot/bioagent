const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const path = require('node:path');
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
if (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 13) || typeof stripTypeScriptTypes !== 'function') {
  throw new Error('payment-cny-offline requires Node >= 22.13 with node:module.stripTypeScriptTypes; use the documented Node runtime.');
}
// Pure/offline contract tests: real crypto, explicit DB/Go stubs; no Prisma client or network.
const paymentSourceDir = path.resolve(__dirname, '../src/lib/payments');
class PaymentError extends Error { constructor(message, status=400) { super(message); this.status=status; } }
function load(file, imports, names, env) {
  let source=stripTypeScriptTypes(fs.readFileSync(path.join(paymentSourceDir, file),'utf8'));
  source=source.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g, (_, binding, name)=>`const ${binding}=__imports[${JSON.stringify(name)}];`);
  source=source.replace(/export\s+(?=(?:async\s+)?function|class|const)/g,'');
  source=source.replace(/await import\("crypto"\)/g,'__imports.crypto');
  return vm.runInNewContext(source+`;({${names.join(',')}})`,{ __imports:imports, process:{env}, Buffer, Headers, Date, console:{info(){},error(){}}, URLSearchParams });
}
function setup() {
  const pair=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
  const pub=pair.publicKey.export({type:'spki',format:'pem'}).toString();
  const env={LIVE_PAYMENTS:'1',PAYMENT_SANDBOX:'0',WECHAT_PAY_APPID:'wx-app',WECHAT_PAY_MCHID:'merchant',WECHAT_PAY_APIV3_KEY:'0123456789abcdef0123456789abcdef',ALIPAY_APP_ID:'ali-app',ALIPAY_SELLER_ID:'seller',ALIPAY_PUBLIC_KEY:pub,PAYMENT_NOTIFY_SECRET:'offline-only'};
  const db={}; let recharges=0; const readiness={fail:false,calls:0};
  const orders={PaymentError,sandboxPaymentsEnabled:()=>env.PAYMENT_SANDBOX==='1'};
  const catalog={isPaymentChannel:v=>['wechat','wecom','alipay','unionpay'].includes(v), liveChannelConfigured:()=>true, CHANNEL_LABEL:{wechat:'wx',alipay:'ali'},instrumentLabel:()=>''};
  const imports={crypto,'@/lib/payments/live-cutover':{livePaymentCutoverReady:()=>true}, // exercise guarded core with a synthetic fence
  '@/lib/payments/control-order-readiness':{assertControlOrderReady:async()=>{readiness.calls++;if(readiness.fail)throw new Error('schema_not_ready')}},'@/lib/db':{prisma:db},'@/lib/billing/wallet':{rechargeInTx:async()=>{recharges++;return{}}},'@/lib/payments/orders':orders,'@/lib/payments/catalog':catalog,'@/lib/payments/pem':{wrapPem:v=>v},'@/lib/payments/wechat-verify':{wechatSerialAllowlist:()=>[],wechatSerialKey:v=>v,wechatNotifyKeys:()=>[{id:'platform',pem:pub}],verifyWechatSignature:(pem,message,sig)=>crypto.verify('RSA-SHA256',Buffer.from(message),pem,Buffer.from(sig,'base64'))}};
  const api=load('notify.ts',imports,['verifyPaymentNotify','assertVerifiedNotifyMatchesOrder','claimVerifiedNotify','creditVerifiedNotify','providerTransactionKey','sandboxNotifySignature'],env);
  function wechat(trade, plaintext=false) {
    const nonce='123456789012', aad='transaction';
    const cipher=crypto.createCipheriv('aes-256-gcm',Buffer.from(env.WECHAT_PAY_APIV3_KEY),Buffer.from(nonce)); cipher.setAAD(Buffer.from(aad));
    const ciphertext=Buffer.concat([cipher.update(JSON.stringify(trade)),cipher.final(),cipher.getAuthTag()]).toString('base64');
    const body=JSON.stringify(plaintext?trade:{resource:{nonce,associated_data:aad,ciphertext}});
    const stamp='1700000000', headnonce='header-nonce';
    const sig=crypto.sign('RSA-SHA256',Buffer.from(`${stamp}\n${headnonce}\n${body}\n`),pair.privateKey).toString('base64');
    return {channel:'wechat',rawBody:body,headers:new Headers({'wechatpay-timestamp':stamp,'wechatpay-nonce':headnonce,'wechatpay-signature':sig,'wechatpay-serial':'platform'})};
  }
  function alipay(fields) {
    const params={...fields,sign_type:'RSA2'};
    const text=Object.keys(params).filter(k=>k!=='sign_type'&&params[k]!==''&&params[k]!==undefined).sort().map(k=>`${k}=${params[k]}`).join('&');
    params.sign=crypto.sign('RSA-SHA256',Buffer.from(text),pair.privateKey).toString('base64');
    return {channel:'alipay',headers:new Headers(),rawBody:new URLSearchParams(params).toString()};
  }
  return {api,env,db,orders,catalog,imports,wechat,alipay,readiness,getRecharges:()=>recharges};
}
const trade=()=>({out_trade_no:'p1',transaction_id:'txn1',trade_state:'SUCCESS',appid:'wx-app',mchid:'merchant',amount:{total:2000,currency:'CNY'}});
const verified=()=>({orderId:'p1',providerOrderId:'txn1',channel:'wechat',mode:'live',amountFen:2000,currency:'CNY',merchantAppId:'wx-app',merchantId:'merchant'});
const order=()=>({id:'p1',userId:'u',channel:'wechat',instrument:'default',status:'pending',amountFen:2000,currency:'CNY',quoteVersion:'CNY_TOPUP_V1',paymentMode:'live',merchantAppId:'wx-app',merchantId:'merchant',providerOrderId:'',providerTxnKey:null,walletAuthority:'local'});

test('real RSA + AES-GCM WeChat success and signed business-field rejection',async()=>{
  const s=setup(); assert.equal((await s.api.verifyPaymentNotify(s.wechat(trade()))).amountFen,2000);
  for(const change of [{trade_state:undefined},{trade_state:'NOTPAY'},{appid:'other'},{mchid:'other'},{transaction_id:''},{out_trade_no:''},{amount:{total:2000,currency:'USD'}},{amount:{total:20.5,currency:'CNY'}},{amount:{total:'2000',currency:'CNY'}}]) await assert.rejects(()=>s.api.verifyPaymentNotify(s.wechat({...trade(),...change})));
  await assert.rejects(()=>s.api.verifyPaymentNotify(s.wechat(trade(),true)));
  const good=s.wechat(trade()); good.rawBody=good.rawBody.replace('transaction','tampered'); await assert.rejects(()=>s.api.verifyPaymentNotify(good),/signature/);
  const encrypted=s.wechat(trade()); s.env.WECHAT_PAY_APIV3_KEY='wrongkeywrongkeywrongkeywrongkey!'; await assert.rejects(()=>s.api.verifyPaymentNotify(encrypted));
});
test('signed Alipay decimal/status/merchant checks, no number or fallback amounts',async()=>{
  const s=setup(); const p={out_trade_no:'p1',trade_no:'ali-txn',trade_status:'TRADE_SUCCESS',app_id:'ali-app',seller_id:'seller',total_amount:'20.00'};
  assert.equal((await s.api.verifyPaymentNotify(s.alipay(p))).amountFen,2000);
  const duplicate=s.alipay(p); duplicate.rawBody+='&trade_no=attacker';
  await assert.rejects(()=>s.api.verifyPaymentNotify(duplicate),/duplicate notify parameter/);
  for(const change of [{trade_status:''},{trade_status:'WAIT_BUYER_PAY'},{app_id:'wrong'},{seller_id:'wrong'},{trade_no:''},{total_amount:'20.001'},{total_amount:'2e1'},{total_amount:' 20.00'},{total_amount:'-20.00'},{total_amount:'9007199254740993'}]) await assert.rejects(()=>s.api.verifyPaymentNotify(s.alipay({...p,...change})));
  delete s.env.ALIPAY_SELLER_ID; await assert.rejects(()=>s.api.verifyPaymentNotify(s.alipay(p)),/未配置/);
});
test('snapshot/version/mode/trade binding rejects before credit, collision-safe key',()=>{
  const s=setup(), v=verified(); s.api.assertVerifiedNotifyMatchesOrder(order(),v,"local");
  for(const change of [{walletAuthority:null},{walletAuthority:'control'},{currency:null},{currency:'USD'},{quoteVersion:null},{quoteVersion:'other'},{paymentMode:'sandbox'},{merchantId:'other'},{providerOrderId:'other'},{providerTxnKey:'other'},{amountFen:2001},{status:'cancelled'}]) assert.throws(()=>s.api.assertVerifiedNotifyMatchesOrder({...order(),...change},v,"local"));
  const key=s.api.providerTransactionKey(v); s.api.assertVerifiedNotifyMatchesOrder({...order(),status:'paid',providerOrderId:'txn1',providerTxnKey:key},v,'local');
  assert.throws(()=>s.api.assertVerifiedNotifyMatchesOrder({...order(),status:'paid'},v,'local'));
  assert.notEqual(s.api.providerTransactionKey({...v,merchantId:'a:b',providerOrderId:'c'}),s.api.providerTransactionKey({...v,merchantId:'a',providerOrderId:'b:c'}));
  assert.equal(s.api.providerTransactionKey({...v,channel:'wecom'}),key);
});
test('sandbox HMAC retains original alias and deterministic provider identity, cannot credit live',async()=>{
  const s=setup(); s.env.PAYMENT_SANDBOX='1'; const sig=s.api.sandboxNotifySignature({orderId:'p1',amountFen:2000,channel:'wecom',ts:1});
  const v=await s.api.verifyPaymentNotify({channel:'wecom',headers:new Headers(),rawBody:JSON.stringify({orderId:'p1',amountFen:2000,ts:1,sig,providerOrderId:'untrusted'})});
  assert.equal(v.providerOrderId,'sandbox_p1'); assert.throws(()=>s.api.assertVerifiedNotifyMatchesOrder(order(),v,"local"));
  s.api.assertVerifiedNotifyMatchesOrder({...order(),paymentMode:'sandbox',merchantAppId:null,merchantId:null},v,'local');
});
test('local claim failure and legacy snapshot fail before recharge; CAS includes old binding',async()=>{
  const s=setup(); let row=order(), write, reads=0;
  const tx={paymentOrder:{findUnique:async()=>{reads++;return row},updateMany:async x=>{write=x; return{count:0}}}};
  s.db.$transaction=fn=>fn(tx);
  await assert.rejects(()=>s.api.creditVerifiedNotify(verified()),/认领冲突/); assert.equal(s.getRecharges(),0);
  assert.equal(write.where.providerOrderId,''); assert.equal(write.where.providerTxnKey,null); assert.equal(write.where.currency,'CNY');
  row={...row,quoteVersion:null}; write=null; await assert.rejects(()=>s.api.creditVerifiedNotify(verified()),/快照/); assert.equal(write,null);
  row={...order(),walletAuthority:'control',providerOrderId:'txn1',providerTxnKey:s.api.providerTransactionKey(verified())};
  await assert.rejects(()=>s.api.creditVerifiedNotify(verified()),/钱包权威/); assert.equal(write,null); assert.equal(s.getRecharges(),0);
  s.readiness.fail=true; const priorReads=reads; await assert.rejects(()=>s.api.creditVerifiedNotify(verified()),/schema_not_ready/); assert.equal(reads,priorReads); assert.equal(write,null);
});
function blockedControl(s) {
  const calls={funds:0,db:0,network:0};
  s.db.$transaction=async()=>{calls.db++;throw new Error('unexpected DB access')};
  s.db.paymentOrder={findUnique:async()=>{calls.db++;throw new Error('unexpected DB access')}};
  const ctrl=load('control-credit.ts',{...s.imports,'next/server':{NextResponse:{json:(body,options)=>({body,status:options?.status??200})}},'@/lib/payments/notify':s.api,'@/lib/control/billing':{ControlCallError:class extends Error{},creditWalletByPhone:async()=>{calls.funds++},creditSessionWallet:async()=>{calls.funds++},readSessionWallet:async()=>{calls.network++}},'@/lib/control/proxy':{callControl:async()=>{calls.network++},transportFailure:()=>null,passthrough:x=>x}},['creditNotifyViaControl','completeSandboxViaControl'],s.env);
  return {ctrl,calls};
}

test('control notify fails closed before DB or external funding for all supplied transactions',async()=>{
  const s=setup(), {ctrl,calls}=blockedControl(s);
  for(const v of [verified(),{...verified(),mode:'sandbox',providerOrderId:'sandbox_p1'},{...verified(),providerOrderId:'retry-after-remote-success'}]) {
    await assert.rejects(()=>ctrl.creditNotifyViaControl(v),e=>e.status===503&&e.message==='control_payment_recipient_binding_unavailable');
  }
  assert.deepEqual(calls,{funds:0,db:0,network:0});
  // Existing orders cannot be marked paid, rebound, released or refunded: no DB/remote access occurs.
});

test('control sandbox completion remains unavailable with both flags enabled; no fake completion',async()=>{
  const s=setup(), {ctrl,calls}=blockedControl(s); s.env.PAYMENT_SANDBOX='1'; s.env.LIVE_PAYMENTS='1';
  for(const id of ['new-control-order','historical-pending','historical-paid','ambiguous-go-already-credited']) {
    const result=await ctrl.completeSandboxViaControl({},id);
    assert.equal(result.status,503); assert.equal(result.body.error,'control_payment_recipient_binding_unavailable');
    assert.equal(result.body.alreadyPaid,undefined); assert.equal(result.body.wallet,undefined);
  }
  assert.deepEqual(calls,{funds:0,db:0,network:0});
  s.env.PAYMENT_SANDBOX='0'; assert.equal((await ctrl.completeSandboxViaControl({},'p1')).status,403);
  assert.deepEqual(calls,{funds:0,db:0,network:0});
});
