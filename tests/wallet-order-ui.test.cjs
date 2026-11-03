const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync}=require('node:fs'); const {join}=require('node:path'); const {stripTypeScriptTypes}=require('node:module');
const source=stripTypeScriptTypes(readFileSync(join(__dirname,'../src/lib/payments/wallet-order-ui.ts'),'utf8'));
const loaded=import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const order={id:'owned',channel:'wechat',amountFen:10000,currency:'CNY',paymentMode:'live',status:'pending'};
const saved={ownerId:'u1',orderId:'owned',channel:'wechat',amountFen:10000,mode:'live',checkout:{mode:'qr',codeUrl:'weixin://example'}};
test('restore requires a matching owned, pending CNY order and payment mode',async()=>{
 const {restoreCheckout}=await loaded; assert.deepEqual(restoreCheckout(order,saved,'u1'),saved.checkout);
 for(const changes of [{id:'another'},{channel:'alipay'},{amountFen:50000},{currency:null},{currency:'USD'},{paymentMode:'sandbox'},{status:'paid'},{status:'expired'},{status:'failed'}]) assert.equal(restoreCheckout({...order,...changes},saved,'u1'),null);
 assert.equal(restoreCheckout(null,saved,'u1'),null); assert.equal(restoreCheckout(order,saved,'u2'),null); assert.equal(restoreCheckout(order,{...saved,checkout:{mode:'sandbox'}},'u1'),null);
 assert.equal(restoreCheckout({...order,paymentMode:'sandbox'},{...saved,mode:'sandbox',checkout:{mode:'sandbox'}},'u1').mode,'sandbox');
});
test('only server statuses map to labels; unknown status stays unknown',async()=>{
 const {walletOrderStatus}=await loaded; for(const [key,value] of Object.entries({pending:'待支付',paid:'已支付',expired:'已过期',failed:'支付失败',cancelled:'已取消',nonsense:'状态待确认'})) assert.equal(walletOrderStatus(key),value);
});
