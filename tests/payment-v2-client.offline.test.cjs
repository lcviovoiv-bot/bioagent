const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
if(typeof stripTypeScriptTypes!=='function') throw Error('Node24 required');
const binding=()=>({protocolVersion:2,ledgerInstanceId:'ledger-one',recipientUserId:'uid-one',recipientSubject:'control:ledger-one:uid-one'});
const input=()=>({...binding(),paymentKey:'payment:order-one',amountFen:2000,currency:'CNY',mode:'live',provider:'wechat',merchantId:'merchant-one',providerTransactionId:'txn-one'});
const receipt=()=>({...input(),ledgerId:'ledger-row',writerEpoch:'epoch-one',createdAt:'2026-11-02T01:02:03.123456789Z'});
function setup(){
  const state={token:'synthetic-service',calls:[],response:null,throwTransport:false};
  let source=stripTypeScriptTypes(fs.readFileSync(require('node:path').join(__dirname,'../src/lib/control/billing.ts'),'utf8'),{mode:'transform'});
  source=source.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g,(_,names,path)=>`const ${names}=imports[${JSON.stringify(path)}];`).replace(/export\s+(?=(?:async\s+)?function|class|const)/g,'');
  const imports={'@/lib/payments/live-cutover':{livePaymentCutoverReady:()=>true}, /* synthetic fence only */ '@/lib/billing/wallet':{InsufficientBalanceError:class extends Error{}},'@/lib/control/config':{controlServiceToken:()=>state.token},'@/lib/control/proxy':{sessionTokenFromRequest:req=>req.headers.get('x-auth-token')||req.headers.get('authorization')||req.headers.get('cookie')||'',callControl:async(req,path,init)=>{state.calls.push({req,path,init}); if(state.throwTransport)throw Error('offline simulated transport failure');return state.response;}}};
  const api=vm.runInNewContext(source+';({resolveControlPaymentRecipientV2,creditControlPaymentV2,lookupControlPaymentCreditV2})',{imports,Request,Headers,Date});
  const respond=(json,changes={})=>{state.response={kind:'http',status:200,contentType:'application/json; charset=utf-8',text:JSON.stringify(json),json,...changes}};
  return {state,api,respond};
}
const asPlain=value=>JSON.parse(JSON.stringify(value));
test('recipient forwards original session request plus service auth and validates binding',async()=>{
  const s=setup();s.respond(binding());const req=new Request('http://synthetic',{headers:{cookie:'zs_session=synthetic',authorization:'Bearer selected-synthetic'}});
  assert.deepEqual(asPlain(await s.api.resolveControlPaymentRecipientV2(req)),binding());
  const call=s.state.calls[0];assert.equal(call.req,req);assert.equal(call.path,'/v2/internal/wallet/payment-recipient');assert.equal(call.init.method,'GET');assert.equal(call.init.body,null);assert.equal(call.init.headers['x-biogenius-service-token'],'synthetic-service');
  await assert.rejects(()=>s.api.resolveControlPaymentRecipientV2(new Request('http://synthetic')),e=>e.status===401);assert.equal(s.state.calls.length,1);
  for(const row of [{...binding(),recipientSubject:'control:other:uid-one'},{...binding(),protocolVersion:1},{...binding(),ledgerInstanceId:'bad\n'}, {...binding(),unexpected:true},null,[]]){s.respond(row);await assert.rejects(()=>s.api.resolveControlPaymentRecipientV2(req),e=>e.status===503)}
});
test('credit returns strict receipt and service-only request with no caller session',async()=>{
  const s=setup();s.respond({receipt:receipt(),replayed:false});
  assert.deepEqual(asPlain(await s.api.creditControlPaymentV2(input())),{receipt:receipt(),replayed:false});
  const c=s.state.calls[0];assert.equal(c.path,'/v2/internal/wallet/payment-credit');assert.equal(c.init.method,'POST');assert.deepEqual(JSON.parse(c.init.body),input());
  for(const key of ['cookie','authorization','x-auth-token'])assert.equal(c.req.headers.get(key),null);
  assert.equal(c.init.headers['x-biogenius-service-token'],'synthetic-service');assert.equal(c.init.headers.cookie,undefined);
  s.respond({receipt:receipt(),replayed:true});assert.equal((await s.api.creditControlPaymentV2(input())).replayed,true);
});
test('every business receipt binding must match, metadata and envelope cannot be missing or malformed',async()=>{
  const s=setup();
  const changes={protocolVersion:1,ledgerInstanceId:'other',recipientUserId:'other',recipientSubject:'control:other:other',paymentKey:'payment:other',amountFen:2001,currency:'USD',mode:'sandbox',provider:'alipay',merchantId:'other',providerTransactionId:'other'};
  for(const [key,value] of Object.entries(changes)){s.respond({receipt:{...receipt(),[key]:value},replayed:false});await assert.rejects(()=>s.api.creditControlPaymentV2(input()),e=>[409,503].includes(e.status),key)}
  for(const key of Object.keys(receipt())){const r=receipt();delete r[key];s.respond({receipt:r,replayed:false});await assert.rejects(()=>s.api.creditControlPaymentV2(input()),e=>e.status===503,key)}
  for(const r of [{...receipt(),ledgerId:''},{...receipt(),writerEpoch:' '},{...receipt(),createdAt:'yesterday'},{...receipt(),createdAt:'2026-02-30T01:02:03Z'},{...receipt(),createdAt:'2026-11-02T24:00:00Z'},{...receipt(),extra:'unknown'}]){s.respond({receipt:r,replayed:false});await assert.rejects(()=>s.api.creditControlPaymentV2(input()),e=>e.status===503)}
  for(const body of [{receipt:receipt()},{receipt:receipt(),replayed:'false'},{receipt:null,replayed:false},{receipt:receipt(),replayed:false,extra:1}]){s.respond(body);await assert.rejects(()=>s.api.creditControlPaymentV2(input()),e=>e.status===503)}
});
test('lookup sends only immutable binding/key, found=false requires explicit null, found=true compares full expected receipt',async()=>{
  const s=setup();s.respond({found:true,receipt:receipt()});assert.equal((await s.api.lookupControlPaymentCreditV2(input())).found,true);
  const c=s.state.calls[0];assert.equal(c.path,'/v2/internal/wallet/payment-credit/lookup');assert.deepEqual(JSON.parse(c.init.body),{...binding(),paymentKey:input().paymentKey});assert.equal(c.req.headers.get('cookie'),null);assert.equal(c.req.headers.get('authorization'),null);
  s.respond({found:false,receipt:null});assert.deepEqual(asPlain(await s.api.lookupControlPaymentCreditV2(input())),{found:false,receipt:null});
  for(const body of [{found:false},{found:false,receipt:receipt()},{found:'false',receipt:null},{found:true,receipt:null},{found:true,receipt:{...receipt(),amountFen:3000}}]){s.respond(body);await assert.rejects(()=>s.api.lookupControlPaymentCreditV2(input()),e=>[409,503].includes(e.status))}
});
test('invalid request snapshot fails before network, no rounding/defaults',async()=>{
  const s=setup();
  for(const v of [{...input(),amountFen:99},{...input(),amountFen:100.1},{...input(),amountFen:5000001},{...input(),amountFen:NaN},{...input(),amountFen:'2000'},{...input(),mode:'sandbox'},{...input(),paymentKey:'payment:x\n'},{...input(),provider:{}},{...input(),extra:true}]){
    await assert.rejects(()=>s.api.creditControlPaymentV2(v));await assert.rejects(()=>s.api.lookupControlPaymentCreditV2(v));
  }assert.equal(s.state.calls.length,0);
});
test('transport, unexpected HTTP, oversized/bad JSON and 409/503 never become success or missing',async()=>{
  const s=setup();
  for(const response of [{kind:'unreachable'},{kind:'bad_base'},{kind:'too_large'}]){s.state.response=response;await assert.rejects(()=>s.api.lookupControlPaymentCreditV2(input()),e=>e.status===503)}
  for(const status of [201,204,302,400,404,409,500,503]){s.respond({found:false,receipt:null},{status});await assert.rejects(()=>s.api.lookupControlPaymentCreditV2(input()),e=>e.status===(status===409?409:503))}
  for(const status of [401,403]){s.respond({}, {status});await assert.rejects(()=>s.api.creditControlPaymentV2(input()),e=>e.status===status)}
  for(const patch of [{contentType:'text/html'},{text:'x'.repeat(8193)},{json:undefined}]){s.respond({receipt:receipt(),replayed:false},patch);await assert.rejects(()=>s.api.creditControlPaymentV2(input()),e=>e.status===503)}
  s.state.throwTransport=true;await assert.rejects(()=>s.api.creditControlPaymentV2(input()),e=>e.status===503);
  const count=s.state.calls.length;s.state.token='';await assert.rejects(()=>s.api.creditControlPaymentV2(input()),e=>e.status===503);assert.equal(s.state.calls.length,count);
});
test('caller mutation while awaiting receipt cannot change expected snapshot',async()=>{
  const s=setup();s.respond({receipt:receipt(),replayed:false});const v=input(),promise=s.api.creditControlPaymentV2(v);v.amountFen=3000;
  assert.equal((await promise).receipt.amountFen,2000);
});
