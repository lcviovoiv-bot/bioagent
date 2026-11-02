import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, createSign, createVerify} from 'node:crypto';
import {createWechatAdapter,createAlipayAdapter} from '../src/lib/payments/providers/reconcile-adapters.mjs';
const merchant=generateKeyPairSync('rsa',{modulusLength:2048}); const platform=generateKeyPairSync('rsa',{modulusLength:2048}); const other=generateKeyPairSync('rsa',{modulusLength:2048});
const now=()=>1760000000000, ts=String(now()/1000); const signature=s=>createSign('RSA-SHA256').update(s).sign(platform.privateKey,'base64');
const wxConfig={mchId:'merchant',appId:'app',merchantSerial:'SERIAL',privateKey:merchant.privateKey.export({type:'pkcs8',format:'pem'}),trustedKeys:{KEY:platform.publicKey},responseKeyId:undefined};
const aliConfig={appId:'app',privateKey:wxConfig.privateKey,alipayPublicKey:platform.publicKey.export({type:'spki',format:'pem'})};
const wxData={appid:'app',mchid:'merchant',out_trade_no:'order1',trade_state:'SUCCESS',transaction_id:'tx',amount:{total:123,currency:'CNY'}};
function wxResponse(data=JSON.stringify(wxData),status=200,override={}) { const nonce='response-nonce'; return new Response(status===204?null:data,{status,headers:{'Wechatpay-Serial':'KEY','Wechatpay-Timestamp':ts,'Wechatpay-Nonce':nonce,'Wechatpay-Signature':signature(`${ts}\n${nonce}\n${data}\n`),...override}}); }
function wxTransport(response) { return async (url,init)=>{ const a=Object.fromEntries([...init.headers.Authorization.matchAll(/(\w+)="([^"]+)"/g)].map(m=>[m[1],m[2]])); const path=new URL(url).pathname+new URL(url).search; assert.equal(createVerify('RSA-SHA256').update(`${init.method}\n${path}\n${a.timestamp}\n${a.nonce_str}\n${init.body||''}\n`).verify(merchant.publicKey,a.signature,'base64'),true); return response; }; }
function aliResponse(d,close=false,change={}) {const key=`alipay_trade_${close?'close':'query'}_response`; const value=JSON.stringify(d); return new Response(`{"${key}":${value},"sign":${JSON.stringify(change.sign??signature(value))}}`,{status:200});}
function aliTransport(response) {return async (url,init)=>{ assert.equal(url,'https://openapi.alipay.com/gateway.do'); const p=new URLSearchParams(init.body); const sig=p.get('sign'); p.delete('sign'); const content=[...p.keys()].sort().map(k=>`${k}=${p.get(k)}`).join('&'); assert.equal(createVerify('RSA-SHA256').update(content).verify(merchant.publicKey,sig,'base64'),true); return response;};}
const aliData={code:'10000',out_trade_no:'order1',trade_no:'tx',trade_status:'TRADE_SUCCESS',total_amount:'1.23'};
test('wechat verifies request, signed query and signed 204 close',async()=>{assert.deepEqual(await createWechatAdapter(wxConfig,wxTransport(wxResponse()),now).query('order1'),{provider:'wechat',operation:'query',orderId:'order1',appId:'app',merchantId:'merchant',state:'SUCCESS',amountFen:123,currency:'CNY',transactionId:'tx'}); assert.equal((await createWechatAdapter(wxConfig,wxTransport(wxResponse('',204)),now).close('order1')).result,'accepted');});
test('wechat rejects untrusted signatures, serials, stale, invalid status, identity and amounts',async()=>{for(const response of [wxResponse(JSON.stringify(wxData),200,{'Wechatpay-Serial':'OTHER'}),wxResponse(JSON.stringify(wxData),200,{'Wechatpay-Signature':createSign('RSA-SHA256').update('fake').sign(other.privateKey,'base64')}),wxResponse(JSON.stringify(wxData),200,{'Wechatpay-Timestamp':'1'}),wxResponse('{}',500),wxResponse(JSON.stringify({...wxData,mchid:'wrong'})),wxResponse(JSON.stringify({...wxData,amount:{total:0,currency:'CNY'}})),wxResponse('{"appid":"app","appid":"app"}')]) await assert.rejects(createWechatAdapter(wxConfig,wxTransport(response),now).query('order1')); await assert.rejects(createWechatAdapter(wxConfig,wxTransport(new Response(null,{status:204})),now).close('order1'));});
test('alipay verifies request and exact raw response, query and close',async()=>{const a=await createAlipayAdapter(aliConfig,aliTransport(aliResponse(aliData)),now).query('order1'); assert.equal(a.amountFen,123); assert.equal(a.state,'TRADE_SUCCESS'); assert.equal('appId' in a,false); const b=await createAlipayAdapter(aliConfig,aliTransport(aliResponse({code:'10000',out_trade_no:'order1',trade_no:'tx'},true)),now).close('order1'); assert.equal(b.result,'accepted');});
test('alipay rejects errors, tampering, duplicate keys, unknown states, amount and identity',async()=>{const cases=[aliResponse({...aliData,code:'40004'}),aliResponse({...aliData,out_trade_no:'wrong'}),aliResponse({...aliData,trade_status:'UNKNOWN'}),aliResponse({...aliData,total_amount:'1.234'}),aliResponse(aliData,false,{sign:signature('other')}),new Response('{"alipay_trade_query_response":{"code":"10000","code":"40004"},"sign":"x"}'),new Response('',{status:500})]; for(const response of cases) await assert.rejects(createAlipayAdapter(aliConfig,aliTransport(response),now).query('order1'));});
test('streaming limit cancels oversized responses before consuming remainder',async()=>{
  let pulls=0,cancelled=false; const stream=new ReadableStream({pull(c){pulls++; c.enqueue(new Uint8Array(65536));},cancel(){cancelled=true;}});
  await assert.rejects(createWechatAdapter(wxConfig,async()=>new Response(stream),now).query('order1'),/response too large/);
  assert.equal(cancelled,true); assert.ok(pulls < 20);
});
test('timeout aborts stalled request and stalled response stream',async()=>{
  let seenSignal; const stuck=async (_url,init)=>{seenSignal=init.signal; return new Promise(()=>{});};
  await assert.rejects(createAlipayAdapter({...aliConfig,timeoutMs:25},stuck,now).query('order1'),/timed out|aborted/); assert.equal(seenSignal.aborted,true);
  let cancelled=false,signal; const stall=async (_url,init)=>{signal=init.signal; return new Response(new ReadableStream({pull(){return new Promise(()=>{});},cancel(){cancelled=true;}}));};
  await assert.rejects(createWechatAdapter({...wxConfig,timeoutMs:25},stall,now).query('order1'),/timed out|aborted/); assert.equal(signal.aborted,true); assert.equal(cancelled,true);
  assert.throws(()=>createAlipayAdapter({...aliConfig,timeoutMs:0},stuck,now),/timeout/);
});
test('rejects deeply nested signed JSON and malformed UTF-8',async()=>{
  const nested=JSON.stringify({...wxData,extra:JSON.parse('['.repeat(70)+'0'+']'.repeat(70))});
  await assert.rejects(createWechatAdapter(wxConfig,wxTransport(wxResponse(nested)),now).query('order1'),/nesting/);
  const malformed=new Response(new Uint8Array([0xff]));
  await assert.rejects(createAlipayAdapter(aliConfig,aliTransport(malformed),now).query('order1'));
});
