const {test}=require('node:test'); const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs'); const {join}=require('node:path'); const {stripTypeScriptTypes}=require('node:module'); const vm=require('node:vm');
class ResponseMock { static json(body,options={}) { return {body,...options}; } }
function fixture({user='user-a', failure=false, control=false}={}) {
 const catalog={CHANNEL_LABEL:{wechat:'微信',alipay:'支付宝'},CHANNEL_PLAN:{wechat:{},alipay:{}},PAYMENT_CHANNELS:['wechat','alipay']};
 const imports={'next/server':{NextResponse:ResponseMock},'@/lib/control/session-user':{requireLinkedUser:async()=>{if(control)throw Error('phone linking must not run');return user}},'@/lib/control/config':{controlProxyEnabled:()=>control},'@/lib/control/billing':{ControlCallError:class extends Error{}},'@/lib/payments/control-subject-orders':{resolveControlOrderOwner:async()=>({protocolVersion:2,ledgerInstanceId:'i',recipientUserId:'u',recipientSubject:'control:i:u'}),listControlSubjectOrders:async()=>[{id:'cpo_a',status:'pending',amountFen:10000}],createControlSubjectOrder:async input=>({order:{id:'cpo_a',amountFen:input.amountFen},checkout:{mode:'qr'}})},'@/lib/payments/catalog':catalog,'@/lib/payments/orders':{listPaymentOrders:async uid=>{if(failure)throw Error('db');return [{id:'p1',userId:uid,status:'pending',amountFen:10000}]},createPaymentOrder:async input=>({order:{id:'p1',userId:input.userId,amountFen:input.amountFen},checkout:{mode:'sandbox'}}),resolvePaymentRoute:async id=>{if(id==='alipay')throw Error('unconfigured');return {paymentMode:'sandbox'}},PaymentError:class extends Error{}},'@/lib/payments/checkout':{detectScene:()=>''}};
 let source=stripTypeScriptTypes(readFileSync(join(__dirname,'../src/app/api/payments/route.ts'),'utf8'));
 source=source.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g,(_,binding,name)=>`const ${binding}=__imports[${JSON.stringify(name)}];`).replace(/export\s+(?=(?:async\s+)?function)/g,'');
 return vm.runInNewContext(source+';({GET,POST})',{__imports:imports,Promise,Array,Error});
}
test('GET binds recent orders to authenticated owner and exposes only checked channel readiness',async()=>{
 const out=await fixture().GET({}); assert.equal(out.body.ownerId,'user-a'); assert.equal(out.body.orders[0].userId,'user-a');
 assert.equal(out.body.channels[0].available,true); assert.equal(out.body.channels[0].mode,'sandbox');
 assert.equal(out.body.channels[1].available,false); assert.equal(out.body.channels[1].mode,null); assert.equal(out.headers['Cache-Control'],'no-store');
});
test('GET fails without fabricating order or channel state when storage fails',async()=>{
 const out=await fixture({failure:true}).GET({}); assert.equal(out.status,503); assert.equal(out.body.orders,undefined); assert.equal(out.headers['Cache-Control'],'no-store');
});

test('POST returns the server-authenticated owner with the order',async()=>{
 const req={json:async()=>({channel:'wechat',amountFen:10000}),headers:new Headers()};
 const out=await fixture().POST(req); assert.equal(out.body.ownerId,'user-a'); assert.equal(out.body.order.userId,'user-a'); assert.equal(out.body.order.amountFen,10000); assert.equal(out.headers['Cache-Control'],'no-store');
});

test('control order endpoints use the authenticated Go subject and never phone-link a Next user',async()=>{
 const api=fixture({control:true}); const get=await api.GET({}); assert.equal(get.body.ownerId,'control:i:u'); assert.equal(get.body.orders[0].id,'cpo_a');
 const post=await api.POST({json:async()=>({channel:'wechat',amountFen:10000}),headers:new Headers()}); assert.equal(post.body.ownerId,'control:i:u'); assert.equal(post.body.order.id,'cpo_a');
});
