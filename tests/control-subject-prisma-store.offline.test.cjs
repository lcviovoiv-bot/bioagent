const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {DatabaseSync}=require('node:sqlite');const {stripTypeScriptTypes}=require('node:module');const {pathToFileURL}=require('node:url');
const migration=import(pathToFileURL(path.join(__dirname,'../scripts/control-order-migration.mjs')).href);
function load(file,imports,names){let source=stripTypeScriptTypes(fs.readFileSync(path.join(__dirname,file),'utf8'),{mode:'transform'});source=source.replace(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g,(_,b,p)=>`const ${b}=imports[${JSON.stringify(p)}];`).replace(/export\s+(?=(?:async\s+)?function|class|const)/g,'');return vm.runInNewContext(source+`;({${names}})`,{imports,Date});}
const adapter=load('../src/lib/payments/control-subject-callback.ts',{},'handleControlSubjectCallback,ControlSubjectPaymentError');
const store=load('../src/lib/payments/control-subject-prisma-store.ts',{'@/lib/payments/control-subject-callback':adapter,'@/lib/control/billing':{creditControlPaymentV2:()=>{throw Error('unconfigured remote')},lookupControlPaymentCreditV2:()=>{throw Error('unconfigured remote')}}},'createControlSubjectPrismaDependencies');
const notice=(id='cpo_a',txn='txnA')=>({orderId:id,channel:'wechat',amountFen:2000,currency:'CNY',mode:'live',merchantAppId:'app1',merchantId:'merchant1',providerOrderId:txn});
const seedRow=(id='cpo_a',uid='uidA')=>({id,protocolVersion:2,ledgerInstanceId:'instance1',recipientUserId:uid,recipientSubject:`control:instance1:${uid}`,channel:'wechat',instrument:'default',amountFen:2000,currency:'CNY',quoteVersion:'CNY_TOPUP_V1',paymentMode:'live',merchantAppId:'app1',merchantId:'merchant1',createdAt:'2026-11-02T00:00:00.000Z',updatedAt:'2026-11-02T00:00:00.000Z'});
const q=s=>'"'+s.replaceAll('"','""')+'"';
async function fixture(){
  const tempRoot=fs.realpathSync.native(require('node:os').tmpdir()),dir=fs.mkdtempSync(path.join(tempRoot,'payment-store-')),db=new DatabaseSync(path.join(dir,'store.db'));
  db.exec("CREATE TABLE PaymentOrder(id TEXT PRIMARY KEY NOT NULL,userId TEXT NOT NULL,channel TEXT NOT NULL,instrument TEXT NOT NULL DEFAULT 'default',amountFen INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending',providerOrderId TEXT NOT NULL DEFAULT '',controlCreditStatus TEXT NOT NULL DEFAULT 'none',controlLedgerId TEXT NOT NULL DEFAULT '',controlCreditKey TEXT NOT NULL DEFAULT '');");
  const ddl=await migration;ddl.migrateControlOrders(db);ddl.assertControlOrderReady(db);
  const state={sql:[],calls:[],receipts:new Map(),failAfterPaid:false,timeout:false,mutate:null,bigints:false,readyCalls:0};
  const raw={
    $queryRawUnsafe:async(sql,...args)=>{state.sql.push({kind:'query',sql,args});const rows=db.prepare(sql).all(...args);return state.bigints?rows.map(row=>({...row,...('amountFen'in row?{amountFen:BigInt(row.amountFen),protocolVersion:BigInt(row.protocolVersion)}:{})})):rows},
    $executeRawUnsafe:async(sql,...args)=>{state.sql.push({kind:'execute',sql,args});const result=db.prepare(sql).run(...args);if(state.failAfterPaid&&sql.includes('"status" = \'paid\''))throw Error('injected_driver_failure_after_paid_update');return Number(result.changes)},
  };
  const client={$transaction:async(fn,options)=>{assert.deepEqual(JSON.parse(JSON.stringify(options)),{maxWait:5000,timeout:10000});db.exec('BEGIN IMMEDIATE');try{const result=await fn(raw);db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}}};
  const ready=async tx=>{assert.equal(tx,raw);state.readyCalls++;ddl.assertControlOrderReady(db)};
  const remote=async(input,lookup)=>{state.calls.push({input:{...input},lookup});if(state.timeout)throw Object.assign(Error('transport_unknown'),{status:503});let receipt=state.receipts.get(input.paymentKey);const replayed=!!receipt;if(receipt&&Object.keys(input).some(key=>receipt[key]!==input[key]))throw Object.assign(Error('remote_conflict'),{status:409});if(!receipt&&!lookup){receipt={...input,ledgerId:'ledger-'+input.paymentKey.replaceAll(':','-'),writerEpoch:'epoch1',createdAt:'2026-11-02T01:02:03.123456789Z'};state.receipts.set(input.paymentKey,receipt)}return lookup?{found:!!receipt,receipt:receipt?{...receipt,...state.mutate}:null}:{receipt:{...receipt,...state.mutate},replayed}};
  const deps=store.createControlSubjectPrismaDependencies(client,ready,{credit:i=>remote(i,false),lookup:i=>remote(i,true)},()=>new Date('2026-11-02T02:00:00.000Z'));
  const seed=(row=seedRow())=>db.prepare('INSERT INTO ControlPaymentOrder('+Object.keys(row).map(q).join(',')+') VALUES('+Object.keys(row).map(()=>'?').join(',')+')').run(...Object.values(row));
  const read=(id='cpo_a')=>db.prepare('SELECT * FROM ControlPaymentOrder WHERE id=?').get(id);
  const claimCount=()=>Number(db.prepare('SELECT COUNT(*) n FROM PaymentProviderClaim').get().n);
  const close=()=>{db.close();const resolved=fs.realpathSync.native(dir);if(path.dirname(resolved)!==tempRoot||!path.basename(resolved).startsWith('payment-store-'))throw Error('cleanup ownership mismatch');fs.rmSync(resolved,{recursive:true,force:true})};
  return{db,raw,client,ready,deps,state,seed,read,claimCount,close};
}
test('actual DDL triggers create claim after store CAS; paid metadata preserves nanosecond Go string',async()=>{const f=await fixture();try{
  f.seed();const result=await adapter.handleControlSubjectCallback(notice(),f.deps);assert.equal(result.alreadyPaid,false);assert.equal(f.claimCount(),1);assert.equal(f.read().status,'paid');assert.equal(f.read().controlReceiptCreatedAt,'2026-11-02T01:02:03.123456789Z');assert.equal(f.read().updatedAt,'2026-11-02T02:00:00.000Z');
  assert.ok(f.state.sql.filter(x=>x.kind==='execute').every(x=>x.sql.startsWith('UPDATE "ControlPaymentOrder"')));assert.ok(f.state.readyCalls>=2);
  assert.equal((await adapter.handleControlSubjectCallback(notice(),f.deps)).alreadyPaid,true);assert.equal(f.state.calls[1].lookup,true);assert.equal(f.claimCount(),1);
}finally{f.close()}});
test('A/B fixed UID, cross-owner same provider transaction and real local/control collision',async()=>{const f=await fixture();try{
  f.seed();f.seed(seedRow('cpo_b','uidB'));await adapter.handleControlSubjectCallback(notice(),f.deps);const calls=f.state.calls.length;assert.equal(f.db.prepare('SELECT ownerOrderId FROM PaymentProviderClaim WHERE providerTxnKey=?').get(JSON.stringify(['wechat','merchant1','txnA'])).ownerOrderId,'cpo_a');
  await assert.rejects(()=>adapter.handleControlSubjectCallback(notice('cpo_b'),f.deps),/invalid_control_transition/);assert.equal(f.state.calls.length,calls);assert.equal(f.read('cpo_b').providerTxnKey,null);
  await adapter.handleControlSubjectCallback(notice('cpo_b','txnB'),f.deps);assert.equal(f.state.calls[1].input.recipientUserId,'uidB');
  f.db.exec("INSERT INTO PaymentOrder(id,userId,channel,amountFen,currency,quoteVersion,paymentMode,walletAuthority,merchantAppId,merchantId) VALUES('local1','u','wechat',2000,'CNY','CNY_TOPUP_V1','live','local','app1','merchant1')");
  f.db.prepare('UPDATE PaymentOrder SET providerOrderId=?,providerTxnKey=? WHERE id=?').run('localTxn',JSON.stringify(['wechat','merchant1','localTxn']),'local1');
  f.seed(seedRow('cpo_c','uidC'));await assert.rejects(()=>adapter.handleControlSubjectCallback(notice('cpo_c','localTxn'),f.deps),/invalid_control_transition/);assert.equal(f.read('cpo_c').providerTxnKey,null);
}finally{f.close()}});
test('real rollback after paid SQL keeps prior committed claim, then same-key retry succeeds',async()=>{const f=await fixture();try{
  f.seed();f.state.failAfterPaid=true;await assert.rejects(()=>adapter.handleControlSubjectCallback(notice(),f.deps),/injected_driver_failure/);assert.equal(f.read().status,'pending');assert.equal(f.read().controlWriterEpoch,null);assert.equal(f.claimCount(),1);assert.equal(f.state.receipts.size,1);
  f.state.failAfterPaid=false;await adapter.handleControlSubjectCallback(notice(),f.deps);assert.equal(f.read().status,'paid');assert.equal(f.state.receipts.size,1);assert.deepEqual(f.state.calls[0].input,f.state.calls[1].input);
}finally{f.close()}});
test('timeout or wrong receipt does not release or rewrite stable claim',async()=>{const f=await fixture();try{
  f.seed();f.state.timeout=true;await assert.rejects(()=>adapter.handleControlSubjectCallback(notice(),f.deps),/transport_unknown/);const bound=f.read();assert.equal(f.claimCount(),1);
  f.state.timeout=false;f.state.mutate={recipientUserId:'other',recipientSubject:'control:instance1:other'};await assert.rejects(()=>adapter.handleControlSubjectCallback(notice(),f.deps),/receipt_conflict/);assert.equal(f.read().status,'pending');assert.equal(f.read().providerTxnKey,bound.providerTxnKey);assert.equal(f.claimCount(),1);
}finally{f.close()}});
test('complete snapshot CAS includes timestamps; stale order cannot be claimed',async()=>{const f=await fixture();try{
  f.seed();const stale=await f.deps.transaction(tx=>tx.findOrder('cpo_a'));
  f.db.prepare('UPDATE ControlPaymentOrder SET updatedAt=? WHERE id=?').run('2026-11-02T00:00:00.001Z','cpo_a');
  await assert.rejects(()=>f.deps.transaction(tx=>tx.claimTransaction(stale,{ownerKind:'control-order',ownerOrderId:'cpo_a',paymentKey:'payment:cpo_a',providerTxnKey:JSON.stringify(['wechat','merchant1','txnA'])},'txnA')),/cas_conflict/);
  assert.equal(f.claimCount(),0);assert.equal(f.read().providerTxnKey,null);
}finally{f.close()}});
test('bound SQL parameters reject injection and raw bigint fields normalize losslessly',async()=>{const f=await fixture();try{
  f.seed();const malicious="cpo_a' OR 1=1 --";assert.equal(await f.deps.transaction(tx=>tx.findOrder(malicious)),null);
  const call=f.state.sql.find(x=>x.args.includes(malicious));assert.ok(call);assert.equal(call.sql.includes(malicious),false);
  f.state.bigints=true;const row=await f.deps.transaction(tx=>tx.findOrder('cpo_a'));assert.equal(row.amountFen,2000);assert.equal(row.protocolVersion,2);
}finally{f.close()}});
test('readiness is mandatory and actual missing-trigger validation prevents store/funding work',async()=>{const f=await fixture();try{
  assert.throws(()=>store.createControlSubjectPrismaDependencies(f.client,undefined),/readiness_required/);f.seed();f.db.exec('DROP TRIGGER control_update_guard');
  await assert.rejects(()=>adapter.handleControlSubjectCallback(notice(),f.deps),/schema_not_ready/);assert.equal(f.state.calls.length,0);assert.equal(f.state.sql.length,0);assert.equal(f.claimCount(),0);
}finally{f.close()}});
