const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');
class NextResponse {static json(body,opts){return {body,status:opts?.status??200}}}
function load(file,imports,names){
 let code=stripTypeScriptTypes(fs.readFileSync(path.join(__dirname,'..',file),'utf8'),{mode:'transform'});
 code=code.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g,(_,binding,name)=>`const ${binding}=__imports[${JSON.stringify(name)}];`)
  .replace(/export\s+(?=(?:async\s+)?function|class|const)/g,'');
 return vm.runInNewContext(code+';({'+names.join(',')+'})',{__imports:imports,NextResponse,URL,Error});
}
test('legacy public wallet POST is retired with either proxy mode and never forwards',async()=>{
 for(const enabled of [false,true]){
  let calls=0;const imports={'next/server':{NextResponse},'@/lib/db':{prisma:{}},'@/lib/auth':{},'@/lib/control/billing':{},
   '@/lib/control/config':{controlProxyEnabled:()=>enabled},'@/lib/control/handlers':{proxyWalletGet:()=>{calls++;throw Error('unexpected')}}};
  const api=load('src/app/api/wallet/route.ts',imports,['POST']);const res=await api.POST({});assert.equal(res.status,410);assert.equal(calls,0);
 }
});
test('legacy proxy helper never calls the Go wallet writer',async()=>{
 let calls=0;const imports={'next/server':{NextResponse},'@/lib/control/adapt':{},'@/lib/control/proxy':{callControl:()=>{calls++;throw Error('unexpected')}}};
 const api=load('src/lib/control/handlers.ts',imports,['proxyWalletRecharge']);const res=await api.proxyWalletRecharge({});assert.equal(res.status,410);assert.equal(calls,0);
});
