const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
class PaymentError extends Error {constructor(message,status=400){super(message);this.status=status}}
function load(file,imports,env,names){
 let code=stripTypeScriptTypes(fs.readFileSync(path.join(__dirname,'../src/lib/payments',file),'utf8'),{mode:'transform'});
 code=code.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g,(_,binding,name)=>`const ${binding}=__imports[${JSON.stringify(name)}];`)
   .replace(/export\s+(?=(?:async\s+)?function|class|const)/g,'');
 return vm.runInNewContext(code+';({'+names.join(',')+'})',{__imports:imports,process:{env},URL,Buffer,Number,Error});
}
test('live payment gate cannot be enabled by environment and blocks before side effects',async()=>{
 for(const env of [{},{LIVE_PAYMENTS:'1',BIOAGENT_CONTROL_PAYMENT_V2:'1',NODE_ENV:'production'},{LIVE_PAYMENTS:'1',NODE_ENV:'test'}]){
  const gate=load('live-cutover.ts',{},env,['livePaymentCutoverReady']);assert.equal(gate.livePaymentCutoverReady(),false);
  const deps={'@/lib/payments/live-cutover':gate,'@/lib/db':{prisma:{}},'@/lib/control/config':{controlProxyEnabled:()=>false},
   '@/lib/payments/control-order-readiness':{assertControlOrderReady:()=>{throw Error('must not touch DB')}},'@/lib/ids':{newId:()=>{throw Error('must not create order')}},
   '@/lib/billing/wallet':{rechargeInTx:()=>{throw Error('must not credit')}},'@/lib/payments/checkout':{},
   '@/lib/payments/catalog':{CHANNEL_LABEL:{},instrumentLabel:()=>'',isPaymentChannel:()=>true,normalizeInstrument:()=>'',liveChannelConfigured:()=>true}};
  const order=load('orders.ts',deps,{...env,LIVE_PAYMENTS:'1'},['resolvePaymentRoute']);
  await assert.rejects(()=>order.resolvePaymentRoute('wechat'),e=>e.status===503&&e.message==='payment_live_cutover_not_ready');
  const cdeps={'@/lib/payments/live-cutover':gate,'@/lib/db':{prisma:{}},'@/lib/payments/control-order-readiness':{},
   '@/lib/payments/control-subject-callback':{},'@/lib/payments/control-subject-prisma-store':{},'@/lib/payments/orders':{PaymentError}};
  const control=load('control-subject-runtime.ts',cdeps,env,['creditVerifiedControlSubject']);
  await assert.rejects(()=>control.creditVerifiedControlSubject({mode:'live'}),e=>e.status===503&&e.message==='payment_live_cutover_not_ready');
  const ndeps={'crypto':require('node:crypto'),'@/lib/payments/live-cutover':gate,'@/lib/payments/control-order-readiness':{},'@/lib/db':{prisma:{ $transaction:()=>{throw Error('must not touch DB')} }},
   '@/lib/billing/wallet':{},'@/lib/payments/orders':{PaymentError,sandboxPaymentsEnabled:()=>false},'@/lib/payments/catalog':{},
   '@/lib/payments/pem':{},'@/lib/payments/wechat-verify':{}};
  const notify=load('notify.ts',ndeps,env,['creditVerifiedNotify']);
  await assert.rejects(()=>notify.creditVerifiedNotify({mode:'live'}),e=>e.status===503&&e.message==='payment_live_cutover_not_ready');
  let calls=0;
  const bdeps={'@/lib/payments/live-cutover':gate,'@/lib/billing/wallet':{InsufficientBalanceError:class extends Error{}},
   '@/lib/control/config':{controlServiceToken:()=>''},'@/lib/control/proxy':{callControl:()=>{calls++;throw Error('must not call Go')},sessionTokenFromRequest:()=>''}};
  const billing=load('../control/billing.ts',bdeps,env,['creditControlPaymentV2']);
  await assert.rejects(()=>billing.creditControlPaymentV2({}),e=>e.status===503&&e.message==='payment_live_cutover_not_ready');
  assert.equal(calls,0);
 }
});
