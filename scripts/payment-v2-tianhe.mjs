/** Opt-in isolated integration harness. Never contact a payment provider. */
import {createCipheriv, createSign, randomBytes} from 'node:crypto';
import {readFileSync,realpathSync,statSync} from 'node:fs';
import {isAbsolute,resolve,relative,sep} from 'node:path';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';

export const NEXT_REV='9aa3ea46ac92a57071db45d3915f713db9a7d12f';
export const GO_REV='478cae761ca37ff57f529f1c293710bc11d40f03';
export function localUrl(raw,protocols=['http:']) {
  const u=new URL(raw); if (!protocols.includes(u.protocol)||!['127.0.0.1','[::1]'].includes(u.hostname)||u.username||u.password||u.pathname!=='/'||u.search||u.hash) throw Error('service URL must be a loopback IP origin');
  return u.origin;
}
export function pgConfig(raw) {
  const u=new URL(raw); const db=decodeURIComponent(u.pathname.slice(1));
  if (!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','[::1]'].includes(u.hostname)||!/^codex_payment_it_[a-z0-9_]{1,40}$/.test(db)||!u.username||!u.password||u.search||u.hash) throw Error('PostgreSQL must be a loopback disposable codex_payment_it_* database');
  return {PGHOST:u.hostname==='[::1]'?'::1':u.hostname,PGPORT:u.port||'5432',PGDATABASE:db,PGUSER:decodeURIComponent(u.username),PGPASSWORD:decodeURIComponent(u.password)};
}
export function safeChild(root, target) {
  if (!isAbsolute(root)||!isAbsolute(target)) throw Error('absolute fixture paths required');
  const base=realpathSync(root), actual=realpathSync(target), r=relative(base,actual);
  if (!r || r==='..' || r.startsWith('..'+sep) || isAbsolute(r) || !statSync(actual).isFile()) throw Error('fixture must be a file beneath fixture root');
  return actual;
}
const required=(env,key)=>{const x=env[key]; if(!x||x!==x.trim()) throw Error(`missing or invalid ${key}`); return x;};
export function safeHeader(value) { if(typeof value!=='string'||/[\x00-\x1f\x7f]/.test(value)) throw Error('invalid sensitive header'); return value; }
const identifier=(v,label)=>{if(!/^[A-Za-z0-9._-]{1,180}$/.test(v)) throw Error(`invalid ${label}`); return v;};
function gitHead(dir, expected) {
  const result=spawnSync('git',['-C',dir,'rev-parse','HEAD'],{encoding:'utf8',timeout:10000});
  if(result.status!==0||result.stdout.trim()!==expected) throw Error('checkout revision mismatch');
  for(const args of [['diff','--quiet'],['diff','--cached','--quiet']]) {const check=spawnSync('git',['-C',dir,...args],{timeout:10000});if(check.status!==0)throw Error('checkout has tracked changes');}
}
async function json(res) { const text=await res.text(); if(text.length>65536) throw Error('response too large'); try{return JSON.parse(text)}catch{throw Error('invalid JSON response')} }
async function goLookup(control,token,binding,paymentKey) {
  const res=await fetch(control+'/v2/internal/wallet/payment-credit/lookup',{method:'POST',headers:{'content-type':'application/json','X-Biogenius-Service-Token':token},body:JSON.stringify({...binding,paymentKey}),signal:AbortSignal.timeout(10000),redirect:'error'});
  if(res.status!==200)throw Error(`lookup HTTP ${res.status}`);return json(res);
}
function notifyBody(order,txId,key) {
  const nonce=randomBytes(12).toString('hex').slice(0,12),aad='codex-fixture';
  const data={out_trade_no:order.id,transaction_id:txId,trade_state:'SUCCESS',appid:order.merchantAppId,mchid:order.merchantId,amount:{total:order.amountFen,currency:'CNY'}};
  const cipher=createCipheriv('aes-256-gcm',Buffer.from(key,'utf8'),Buffer.from(nonce));cipher.setAAD(Buffer.from(aad));
  const encrypted=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64');
  return JSON.stringify({resource:{algorithm:'AEAD_AES_256_GCM',ciphertext:encrypted,nonce,associated_data:aad}});
}
export async function run(env=process.env) {
  if(env.PAYMENT_IT_ACK!=='DISPOSABLE_LOOPBACK_SYNTHETIC_ONLY'||env.PAYMENT_IT_EGRESS!=='ISOLATED_NO_PROVIDER_ACCESS') throw Error('explicit disposable and no-provider-egress attestations required');
  const next=localUrl(required(env,'PAYMENT_IT_NEXT_ORIGIN')),control=localUrl(required(env,'PAYMENT_IT_GO_ORIGIN'));
  const pg=pgConfig(required(env,'PAYMENT_IT_PG_URL'));
  const root=required(env,'PAYMENT_IT_FIXTURE_ROOT'),sqlite=safeChild(root,required(env,'PAYMENT_IT_SQLITE')),privateKeyPath=safeChild(root,required(env,'PAYMENT_IT_SIGNING_KEY'));
  if (!sqlite.endsWith('payment_it.sqlite')) throw Error('dedicated payment_it.sqlite required');
  const nextDir=resolve(required(env,'PAYMENT_IT_NEXT_CHECKOUT')),goDir=resolve(required(env,'PAYMENT_IT_GO_CHECKOUT'));
  gitHead(nextDir,NEXT_REV);gitHead(goDir,GO_REV);
  const orderId=identifier(required(env,'PAYMENT_IT_ORDER_ID'),'order id'),txId=identifier(required(env,'PAYMENT_IT_PROVIDER_TXN'),'transaction id');
  if(!orderId.startsWith('cpo_it_')||!txId.startsWith('it_tx_')) throw Error('synthetic fixture IDs required');
  const merchant=identifier(required(env,'PAYMENT_IT_MERCHANT_ID'),'merchant'),app=identifier(required(env,'PAYMENT_IT_APP_ID'),'app'),serial=identifier(required(env,'PAYMENT_IT_PLATFORM_SERIAL'),'serial');
  if(!merchant.startsWith('it_')||!app.startsWith('it_')||!serial.startsWith('IT_')) throw Error('synthetic merchant, app and key identifiers required');
  const apiKey=required(env,'PAYMENT_IT_WECHAT_API_V3_KEY'); if(!/^[\x21-\x7e]{32}$/.test(apiKey))throw Error('synthetic API key must be 32 ASCII bytes');
  const token=safeHeader(required(env,'PAYMENT_IT_SERVICE_TOKEN')),cookie=safeHeader(required(env,'PAYMENT_IT_SESSION_COOKIE'));
  const psql=required(env,'PAYMENT_IT_PSQL'); if(!isAbsolute(psql))throw Error('absolute psql path required');
  const epoch=identifier(required(env,'PAYMENT_IT_WRITER_EPOCH'),'writer epoch');if(!epoch.startsWith('it_epoch_'))throw Error('synthetic writer epoch required');
  const cleanEnv={PATH:process.env.PATH||'',...(process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{}),...pg,PGCONNECT_TIMEOUT:'5',PGSSLMODE:'disable'};
  const pgQuery=sql=>{const result=spawnSync(psql,['-X','-A','-t','-v','ON_ERROR_STOP=1','-c',sql],{env:cleanEnv,encoding:'utf8',timeout:10000});if(result.status!==0)throw Error('PostgreSQL fixture query failed');return result.stdout.trim();};
  let authority;try{authority=JSON.parse(pgQuery("SELECT row_to_json(a) FROM (SELECT instance_id,active_writer_epoch,credits_enabled FROM payment_authority WHERE singleton=1) a"))}catch{throw Error('PostgreSQL fixture authority unavailable')}
  if(authority.active_writer_epoch!==epoch||authority.credits_enabled!==true)throw Error('PostgreSQL fixture authority not enabled for synthetic epoch');
  const recipient=await fetch(control+'/v2/internal/wallet/payment-recipient',{headers:{'X-Biogenius-Service-Token':token,cookie},signal:AbortSignal.timeout(10000),redirect:'error'});
  if(recipient.status!==200)throw Error(`recipient HTTP ${recipient.status}`);
  const binding=await json(recipient);
  for(const k of ['ledgerInstanceId','recipientUserId'])identifier(binding[k],k);
  if(binding.protocolVersion!==2||binding.recipientSubject!==`control:${binding.ledgerInstanceId}:${binding.recipientUserId}`||binding.ledgerInstanceId!==authority.instance_id)throw Error('recipient binding mismatch');
  const balanceQuery=()=>{const raw=pgQuery(`SELECT available FROM user_wallets WHERE user_id='${binding.recipientUserId}'`);if(!/^-?\d+$/.test(raw)||!Number.isSafeInteger(Number(raw)))throw Error('fixture wallet missing or invalid');return Number(raw);};
  const balanceBefore=balanceQuery();
  const userOrders=await fetch(next+'/api/payments',{headers:{cookie},signal:AbortSignal.timeout(10000),redirect:'error'});
  if(userOrders.status!==200||(await json(userOrders)).ownerId!==binding.recipientSubject)throw Error('BFF subject mismatch');
  const db=new DatabaseSync(sqlite,{readOnly:true});
  const readOrder=()=>db.prepare('SELECT id,protocolVersion,ledgerInstanceId,recipientUserId,recipientSubject,channel,amountFen,currency,paymentMode,merchantAppId,merchantId,status,providerOrderId,providerTxnKey,controlCreditKey,controlLedgerId,controlWriterEpoch,controlReceiptCreatedAt FROM ControlPaymentOrder WHERE id=?').get(orderId);
  try {
    const o=readOrder();
    if(!o||o.protocolVersion!==2||o.ledgerInstanceId!==binding.ledgerInstanceId||o.recipientUserId!==binding.recipientUserId||o.recipientSubject!==binding.recipientSubject||o.channel!=='wechat'||o.currency!=='CNY'||o.paymentMode!=='live'||o.merchantId!==merchant||o.merchantAppId!==app||o.status!=='pending'||o.providerTxnKey!==null||o.providerOrderId!==''||!Number.isSafeInteger(o.amountFen)||o.amountFen<100||o.amountFen>5000000)throw Error('pre-seeded order does not match synthetic fixture');
    const paymentKey=`payment:${orderId}`;const before=await goLookup(control,token,binding,paymentKey);if(before.found!==false||before.receipt!==null)throw Error('payment key already exists');
    const body=notifyBody(o,txId,apiKey);const timestamp=String(Math.floor(Date.now()/1000)),nonce=randomBytes(16).toString('hex');const signer=createSign('RSA-SHA256');signer.update(`${timestamp}\n${nonce}\n${body}\n`);const signature=signer.sign(readFileSync(privateKeyPath),'base64');
    const headers={'content-type':'application/json','Wechatpay-Serial':serial,'Wechatpay-Timestamp':timestamp,'Wechatpay-Nonce':nonce,'Wechatpay-Signature':signature};
    for(let i=0;i<2;i++){const res=await fetch(next+'/api/payments/notify/wechat',{method:'POST',headers,body,signal:AbortSignal.timeout(15000),redirect:'error'});if(res.status!==200)throw Error(`synthetic callback HTTP ${res.status}`);}
    const after=await goLookup(control,token,binding,paymentKey);const r=after.receipt;
    if(after.found!==true||!r||r.paymentKey!==paymentKey||r.providerTransactionId!==txId||r.merchantId!==merchant||r.provider!=='wechat'||r.mode!=='live'||r.currency!=='CNY'||r.amountFen!==o.amountFen||r.recipientSubject!==binding.recipientSubject||r.ledgerInstanceId!==binding.ledgerInstanceId||r.recipientUserId!==binding.recipientUserId||!r.ledgerId||r.writerEpoch!==epoch||!r.createdAt)throw Error('Go receipt mismatch');
    const changed={...binding,paymentKey,amountFen:o.amountFen===5000000?o.amountFen-1:o.amountFen+1,currency:'CNY',mode:'live',provider:'wechat',merchantId:merchant,providerTransactionId:txId};
    const conflict=await fetch(control+'/v2/internal/wallet/payment-credit',{method:'POST',headers:{'content-type':'application/json','X-Biogenius-Service-Token':token},body:JSON.stringify(changed),signal:AbortSignal.timeout(10000),redirect:'error'});
    if(conflict.status!==409)throw Error('changed payment tuple was not rejected');
    const paid=readOrder();if(paid.status!=='paid'||paid.providerOrderId!==txId||paid.controlCreditKey!==paymentKey||paid.controlLedgerId!==r.ledgerId||paid.controlWriterEpoch!==r.writerEpoch||paid.controlReceiptCreatedAt!==r.createdAt)throw Error('SQLite receipt mismatch');
    const ledger=identifier(r.ledgerId,'ledger id');
    const sql=`SELECT count(*) FROM payment_receipts_v2 r JOIN wallet_ledger l ON l.id=r.ledger_id WHERE r.payment_key='${paymentKey}' AND r.user_id='${binding.recipientUserId}' AND r.provider_transaction_id='${txId}' AND r.merchant_id='${merchant}' AND r.amount_fen=${o.amountFen} AND r.ledger_id='${ledger}' AND l.user_id=r.user_id AND l.kind='recharge' AND l.amount=r.amount_fen AND l.idempotency_key='payment-v2:${paymentKey}'`;
    if(pgQuery(sql)!=='1')throw Error('PostgreSQL receipt/ledger check failed');
    const balanceAfter=balanceQuery();
    if(!Number.isSafeInteger(balanceAfter)||balanceAfter-balanceBefore!==o.amountFen)throw Error('wallet balance delta mismatch');
    return {ok:true,nextRevision:NEXT_REV,goRevision:GO_REV,callbackReplayCount:2,postgresReceiptRows:1,provider:'synthetic WeChat notification; no gateway'};
  } finally {db.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  run().then(result=>console.log(JSON.stringify(result))).catch(()=>{console.error('integration refused or failed; inspect isolated test setup');process.exitCode=1});
}
