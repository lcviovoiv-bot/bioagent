const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
function load(file,imports,names){
 // 被测模块还会 import 与用例无关的只读依赖（目前是 walletAuthority()）。
 // 这些依赖缺一条就让整个模块解构失败，而每个用例只关心自己注入的那几个，
 // 所以给一份默认 stub；显式传入的 imports 优先。
 const scope={'@/lib/control/wallet-authority':{walletAuthority:()=> 'local'},...imports};
 let source=stripTypeScriptTypes(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{mode:'transform'});
 source=source.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g,(_,binding,name)=>`const ${binding}=imports[${JSON.stringify(name)}];`).replace(/export\s+(?=(?:async\s+)?function|class|const)/g,'');
 return vm.runInNewContext(source+';({'+names.join(',')+'})',{imports:scope,URL,Number,Error,Buffer,TextDecoder});
}
test('legacy or missing evidence never becomes proof of local, failed, pending or credited',()=>{
 const api=load('src/lib/payments/reconcile.ts',{'@/lib/db':{prisma:{}},'@/lib/control/config':{}},['classifyPaymentCredit']);
 for(const proxy of [true,false])for(const prismaStatus of ['paid','pending'])for(const controlCreditStatus of ['credited','none','failed'])for(const go of ['credited','missing','amount_mismatch','unknown']){
  const result=api.classifyPaymentCredit({proxy,prismaStatus,controlCreditStatus,go});assert.equal(result.alignment,'unchecked');assert.match(result.detail,/independent reconciliation/);
 }
});
test('inventory uses id cursor without phone lookup and discloses incomplete scope',async()=>{
 const calls=[];const orders=['a','b /汉','c'].map(id=>({id,user:{phone:'fixture'},channel:'wechat',amountFen:100,status:'paid',controlCreditStatus:'none',controlCreditKey:'',controlLedgerId:'',paidAt:null}));
 const prisma={paymentOrder:{findMany:async q=>{calls.push(q);return orders.filter(x=>!q.where||x.id>q.where.id.gt).slice(0,q.take)}}};
 const api=load('src/lib/payments/reconcile.ts',{'@/lib/db':{prisma},'@/lib/control/config':{controlProxyEnabled:()=>true}},['listPaymentReconciliation']);
 const first=await api.listPaymentReconciliation(2);assert.equal(JSON.parse(Buffer.from(first.nextCursor,'base64url').toString('utf8')).id,'b /汉');assert.equal(first.orders.length,2);assert.equal(first.summary.unchecked,2);assert.equal(first.coverage.controlSubjectOrdersIncluded,false);assert.equal(first.coverage.ledgerEvidenceIncluded,false);assert.equal(first.orders[0].go,'unknown');assert.equal(first.orders[0].controlCreditKey,null);
 const second=await api.listPaymentReconciliation(2,first.nextCursor);assert.equal(second.orders[0].orderId,'c');assert.equal(second.nextCursor,null);assert.equal(calls[1].where.id.gt,'b /汉');await assert.rejects(()=>api.listPaymentReconciliation(2,'bad/cursor'),/invalid_reconciliation_cursor/);
});
test('admin inventory route rejects malformed cursor before DB lookup',async()=>{
 let calls=0;class NextResponse{static json(body,options){return{body,status:options?.status??200}}}
 const imports={'next/server':{NextResponse},'@/lib/auth':{requireAdmin:async()=>({admin:{username:'fixture'}})},'@/lib/payments/reconcile':{decodeReconciliationCursor:c=>{if(c==='bad/cursor')throw Error('invalid');return c},listPaymentReconciliation:async(take,cursor)=>{calls++;return{take,cursor}}}};
 const api=load('src/app/api/ops/payments/reconciliation/route.ts',imports,['GET']);
 assert.equal((await api.GET({url:'http://localhost/?cursor=bad%2Fcursor'})).status,400);assert.equal(calls,0);
 const ok=await api.GET({url:'http://localhost/?take=3&cursor=pay_1'});assert.equal(ok.body.cursor,'pay_1');assert.equal(calls,1);
});

test('oversized historical IDs stop pagination explicitly for manual export',async()=>{
 const huge='x'.repeat(7000),rows=[{id:huge,user:{phone:'fixture'},channel:'wechat',amountFen:100,status:'paid',controlCreditStatus:'none',controlCreditKey:'',controlLedgerId:'',paidAt:null},{id:'z',user:{phone:'fixture'},channel:'wechat',amountFen:100,status:'paid',controlCreditStatus:'none',controlCreditKey:'',controlLedgerId:'',paidAt:null}];
 const api=load('src/lib/payments/reconcile.ts',{'@/lib/db':{prisma:{paymentOrder:{findMany:async()=>rows}}},'@/lib/control/config':{controlProxyEnabled:()=>false}},['listPaymentReconciliation']);
 const result=await api.listPaymentReconciliation(1);assert.equal(result.nextCursor,null);assert.equal(result.coverage.hasMore,true);assert.equal(result.coverage.manualExportRequired,true);
});
test('versioned cursor preserves empty and Unicode IDs and rejects malformed payloads',()=>{
 const api=load('src/lib/payments/reconcile.ts',{'@/lib/db':{prisma:{}},'@/lib/control/config':{}},['decodeReconciliationCursor']);
 const encode=id=>Buffer.from(JSON.stringify({v:1,id})).toString('base64url');
 for(const id of ['', 'legacy/订单:42', ' spaced '])assert.equal(api.decodeReconciliationCursor(encode(id)),id);
 for(const value of ['', 'a/', Buffer.from(JSON.stringify({v:2,id:'x'})).toString('base64url'), Buffer.from(JSON.stringify({v:1,id:5})).toString('base64url'), encode('x')+'='])assert.throws(()=>api.decodeReconciliationCursor(value),/invalid_reconciliation_cursor/);
});
