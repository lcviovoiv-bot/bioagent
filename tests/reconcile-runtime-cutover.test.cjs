const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const ts=require('typescript');
test('runtime rejects query and close before provider, credit or database access while cutover is off',async()=>{
 const calls=[];
 const source=ts.transpileModule(readFileSync(__dirname+'/../src/lib/payments/provider-reconcile-runtime.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};
 vm.runInNewContext(source,{exports,process:{env:{BIOAGENT_PAYMENT_RECONCILIATION_V1:'1'}},require:name=>{
  if(name==='@/lib/payments/live-cutover')return {livePaymentCutoverReady:()=>false};
  return new Proxy({}, {get:(_,key)=>{calls.push([name,key]);throw Error('unexpected dependency access');}});
 }});
 for(const operation of ['query','close'])await assert.rejects(exports.reconcilePayment({kind:'local',userId:'owner'},'order',operation),/payment_live_cutover_not_ready/);
 assert.deepEqual(calls,[]);
});
