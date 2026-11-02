const {test} = require('node:test');
const assert = require('node:assert/strict');
const {DatabaseSync}=require('node:sqlite');
const {stripTypeScriptTypes}=require('node:module');
const fs=require('node:fs'); const path=require('node:path'); const vm=require('node:vm');
const base=path.resolve(__dirname,'..');
async function make(){
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE PaymentOrder (id TEXT NOT NULL PRIMARY KEY, userId TEXT NOT NULL, channel TEXT NOT NULL, instrument TEXT NOT NULL, amountFen INTEGER NOT NULL, providerOrderId TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', controlCreditStatus TEXT NOT NULL DEFAULT 'none', controlLedgerId TEXT NOT NULL DEFAULT '', controlCreditKey TEXT NOT NULL DEFAULT '')");
 const {migratePaymentOrders}=await import(require('node:url').pathToFileURL(path.join(base,'scripts/payment-migration.mjs')).href); migratePaymentOrders(db);
 const ddl=JSON.parse(fs.readFileSync(path.join(base,'src/lib/payments/migration-ddl.json'),'utf8'));
 let code=stripTypeScriptTypes(fs.readFileSync(path.join(base,'src/lib/payments/payment-readiness.ts'),'utf8'));
 code=code.replace(/import ddl from [^;]+;/,'const ddl=__ddl;').replace(/export\s+(?=(?:async\s+)?function)/g,'');
 const api=vm.runInNewContext(code+';({assertPaymentSchemaReady})',{__ddl:ddl,Error,Number,String,Map,Object});
 const prisma={$queryRawUnsafe:async(sql,...args)=>db.prepare(sql).all(...args)};
 return {db,api,prisma};
}
test('runtime readiness accepts exact installed schema and rejects a removed or altered guard',async()=>{
 const {db,api,prisma}=await make();
 await api.assertPaymentSchemaReady(prisma);
 db.exec('DROP TRIGGER payment_snapshot_update');
 await assert.rejects(()=>api.assertPaymentSchemaReady(prisma),/payment_schema_not_ready/);
 db.exec('CREATE TRIGGER payment_snapshot_update BEFORE UPDATE ON PaymentOrder BEGIN SELECT 1; END');
 await assert.rejects(()=>api.assertPaymentSchemaReady(prisma),/payment_schema_not_ready/);
 db.close();
});
