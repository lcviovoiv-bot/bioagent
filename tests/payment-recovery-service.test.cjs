const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),{stripTypeScriptTypes}=require('node:module');
const root=path.join(__dirname,'..');
function load(file,imports,names,extras={}){let source=stripTypeScriptTypes(fs.readFileSync(path.join(root,file),'utf8'),{mode:'transform'});source=source.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g,(_,binding,name)=>`const ${binding}=__imports[${JSON.stringify(name)}];`).replace(/export\s+(?=(?:async\s+)?function|const|class)/g,'');return vm.runInNewContext(source+';({'+names+'})',{__imports:imports,Buffer,TextDecoder,process:{env:{}},Error,...extras});}
class NextResponse {constructor(body,options){this.body=body;this.status=options?.status??200}static json(body,options){return new NextResponse(body,options)}}
const secret='long-service-only-credential-123456789';
const service=load('src/lib/payments/recovery-service.ts',{'node:crypto':require('node:crypto'),'@/lib/db':{prisma:{}},'@/lib/control/billing':{lookupControlPaymentCreditV2:()=>{throw Error('must not lookup')}},'@/lib/payments/live-cutover':{livePaymentCutoverReady:()=>false}},'authenticatePaymentRecovery,processPaymentRecovery');
test('service authentication requires dedicated nonempty credential',()=>{
 assert.equal(service.authenticatePaymentRecovery(`Bearer ${secret}`,secret),true);
 for(const [header,key] of [[null,secret],[`Bearer ${secret}x`,secret],[`Bearer ${secret} `,secret],[`Bearer ${secret}`,'short'],[`Basic ${secret}`,secret],[`Bearer ${secret}`,undefined]])assert.equal(service.authenticatePaymentRecovery(header,key),false);
});
test('cutover gate blocks actual worker before SQLite or Go access',async()=>{await assert.rejects(()=>service.processPaymentRecovery('00000000-0000-0000-0000-000000000001','operation'),/payment_live_cutover_not_ready/)});
test('recovery HTTP accepts only authenticated case and operation IDs, never a client receipt',async()=>{
 let calls=0;const api=load('src/app/api/internal/payments/recover/route.ts',{'next/server':{NextResponse},'@/lib/payments/recovery-service':{authenticatePaymentRecovery:h=>service.authenticatePaymentRecovery(h,secret),processPaymentRecovery:async()=>{calls++;return {state:'completed'}}}},'POST');
 const request=(body,auth=`Bearer ${secret}`)=>new Request('http://local/api/internal/payments/recover',{method:'POST',headers:{authorization:auth,'content-type':'application/json'},body:JSON.stringify(body)});
 const body={caseId:'00000000-0000-0000-0000-000000000001',operationId:'op-1'};
 assert.equal((await api.POST(request(body,'Bearer wrong'))).status,401);assert.equal((await api.POST(request({...body,receipt:{}}))).status,400);assert.equal(calls,0);
 assert.equal((await api.POST(request(body))).status,200);assert.equal(calls,1);
});
