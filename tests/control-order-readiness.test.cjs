const {test}=require('node:test'); const assert=require('node:assert/strict'); const {DatabaseSync}=require('node:sqlite'); const {stripTypeScriptTypes}=require('node:module'); const fs=require('node:fs'); const path=require('node:path'); const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
function load(file,imports,exportName){let source=stripTypeScriptTypes(fs.readFileSync(path.join(root,file),'utf8'));source=source.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g,(_,binding,name)=>`const ${binding}=__imports[${JSON.stringify(name)}];`).replace(/export\s+(?=(?:async\s+)?function)/g,'');return vm.runInNewContext(source+`;({${exportName}})`,{__imports:imports,Error,Number,String,Map,Object,Set})[exportName];}
test('runtime global readiness uses actual migration and rejects missing guard',async()=>{
 const db=new DatabaseSync(':memory:');db.exec("CREATE TABLE PaymentOrder (id TEXT NOT NULL PRIMARY KEY,userId TEXT NOT NULL,channel TEXT NOT NULL,instrument TEXT NOT NULL DEFAULT 'checkout',amountFen INTEGER NOT NULL,providerOrderId TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending',controlCreditStatus TEXT NOT NULL DEFAULT 'none',controlLedgerId TEXT NOT NULL DEFAULT '',controlCreditKey TEXT NOT NULL DEFAULT '')");
 const {migrateControlOrders}=await import(require('node:url').pathToFileURL(path.join(root,'scripts/control-order-migration.mjs')).href);migrateControlOrders(db);
 const paymentDdl=JSON.parse(fs.readFileSync(path.join(root,'src/lib/payments/migration-ddl.json'),'utf8'));const controlDdl=JSON.parse(fs.readFileSync(path.join(root,'src/lib/payments/control-order-ddl.json'),'utf8'));
 const payment=load('src/lib/payments/payment-readiness.ts',{'./migration-ddl.json':paymentDdl},'assertPaymentSchemaReady');
 const ready=load('src/lib/payments/control-order-readiness.ts',{'./control-order-ddl.json':controlDdl,'./payment-readiness':{assertPaymentSchemaReady:payment}},'assertControlOrderReady');
 const prisma={$queryRawUnsafe:async(sql,...args)=>db.prepare(sql).all(...args)};
 await ready(prisma);db.exec('DROP TRIGGER control_after_claim');await assert.rejects(()=>ready(prisma),/schema_not_ready/);db.close();
});
