const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {stripTypeScriptTypes}=require('node:module');const {DatabaseSync}=require('node:sqlite');
if(typeof stripTypeScriptTypes!=='function')throw Error('Requires Node >=22.13; verified on Node24');
// Contract test with a custom SQLite fixture/store and stub Go responses, not final migration/Prisma/HTTP verification.
let source=stripTypeScriptTypes(fs.readFileSync(path.resolve(__dirname,'../src/lib/payments/control-subject-callback.ts'),'utf8'),{mode:'transform'}).replace(/export\s+(?=(?:async\s+)?function|class|const)/g,'');
const {handleControlSubjectCallback:handle,recoverClaimedControlSubject:recover}=vm.runInNewContext(source+';({handleControlSubjectCallback,recoverClaimedControlSubject})',{Date});
const base=(id='cpo_a',uid='uidA',instance='instance1')=>({id,protocolVersion:2,ledgerInstanceId:instance,recipientUserId:uid,recipientSubject:`control:${instance}:${uid}`,channel:'wechat',instrument:'default',amountFen:2000,currency:'CNY',quoteVersion:'CNY_TOPUP_V1',paymentMode:'live',merchantAppId:'app1',merchantId:'merchant1',providerOrderId:'',providerTxnKey:null,status:'pending',controlCreditKey:'',controlLedgerId:'',controlWriterEpoch:null,controlReceiptCreatedAt:null,createdAt:'2026-11-02T00:00:00.000Z',updatedAt:'2026-11-02T00:00:00.000Z'});
const notice=(id='cpo_a',txn='txnA')=>({orderId:id,channel:'wechat',amountFen:2000,currency:'CNY',mode:'live',merchantAppId:'app1',merchantId:'merchant1',providerOrderId:txn});
const q=s=>'"'+s.replaceAll('"','""')+'"';
function fixture(){
  const tempRoot=fs.realpathSync.native(require('node:os').tmpdir());const dir=fs.mkdtempSync(path.join(tempRoot,'payment-subject-'));const db=new DatabaseSync(path.join(dir,'fixture.db'));
  // TEST FIXTURE ONLY. This is not Atlas's migration or evidence of production schema readiness.
  const nullable=new Set(['providerTxnKey','controlWriterEpoch','controlReceiptCreatedAt']);
  db.exec('CREATE TABLE ControlPaymentOrder('+Object.keys(base()).map(k=>q(k)+' '+(['protocolVersion','amountFen'].includes(k)?'INTEGER':'TEXT')+(nullable.has(k)?'':' NOT NULL')+(k==='id'?' PRIMARY KEY':'')).join(',')+');');
  db.exec("CREATE TABLE PaymentProviderClaim(providerTxnKey TEXT PRIMARY KEY NOT NULL,paymentKey TEXT NOT NULL UNIQUE,ownerKind TEXT NOT NULL CHECK(ownerKind IN ('local-order','control-order')),ownerOrderId TEXT NOT NULL,UNIQUE(ownerKind,ownerOrderId));");
  // This fixture models the reviewed ordering, but is NOT the production migration.
  db.exec(`CREATE TRIGGER fixture_claim_insert_guard BEFORE INSERT ON PaymentProviderClaim
    WHEN NEW.ownerKind='control-order' BEGIN
    SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM ControlPaymentOrder WHERE id=NEW.ownerOrderId
      AND providerTxnKey=NEW.providerTxnKey AND controlCreditKey=NEW.paymentKey
      AND NEW.paymentKey='payment:'||id) THEN RAISE(ABORT,'fixture_claim_requires_bound_order') END; END;
    CREATE TRIGGER fixture_auto_claim AFTER UPDATE ON ControlPaymentOrder
    WHEN OLD.providerTxnKey IS NULL AND NEW.providerTxnKey IS NOT NULL BEGIN
      INSERT INTO PaymentProviderClaim(providerTxnKey,paymentKey,ownerKind,ownerOrderId)
      VALUES(NEW.providerTxnKey,NEW.controlCreditKey,'control-order',NEW.id); END;`);
  const immutable=['id','protocolVersion','ledgerInstanceId','recipientUserId','recipientSubject','channel','instrument','amountFen','currency','quoteVersion','paymentMode','merchantAppId','merchantId','createdAt'];
  db.exec('CREATE TRIGGER fixture_immutable BEFORE UPDATE ON ControlPaymentOrder BEGIN SELECT CASE WHEN '+immutable.map(k=>'NEW.'+q(k)+' IS NOT OLD.'+q(k)).join(' OR ')+" OR (OLD.providerTxnKey IS NOT NULL AND NEW.providerTxnKey IS NOT OLD.providerTxnKey) OR (OLD.controlCreditKey <> '' AND NEW.controlCreditKey IS NOT OLD.controlCreditKey) THEN RAISE(ABORT,'fixture_immutable') END; END;");
  const state={calls:[],receipts:new Map(),timeout:false,conflict:false,mutate:null,forceCASFailure:false};
  const encode=v=>v instanceof Date?v.toISOString():v;
  const where=row=>({sql:Object.keys(row).map(k=>q(k)+(row[k]===null?' IS NULL':' = ?')).join(' AND '),args:Object.values(row).filter(v=>v!==null).map(encode)});
  const read=id=>db.prepare('SELECT * FROM ControlPaymentOrder WHERE id=?').get(id)||null;
  const update=(expected,data)=>{const w=where(expected);return Number(db.prepare('UPDATE ControlPaymentOrder SET '+Object.keys(data).map(k=>q(k)+' = ?').join(',')+' WHERE '+w.sql).run(...Object.values(data),...w.args).changes)};
  const assertClaim=async claim=>{const found=db.prepare('SELECT * FROM PaymentProviderClaim WHERE providerTxnKey=?').get(claim.providerTxnKey);if(!found||Object.entries(claim).some(([k,v])=>found[k]!==v))throw Error('fixture_claim_conflict')};
  const tx={
    assertReady:async()=>{for(const table of ['ControlPaymentOrder','PaymentProviderClaim'])if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))throw Error('fixture_not_ready')},
    findOrder:async id=>read(id),
    claimTransaction:async(expected,claim,providerOrderId)=>{
      const canonical=JSON.stringify([expected.channel==='wecom'?'wechat':expected.channel,expected.merchantId,providerOrderId]);
      if(claim.providerTxnKey!==canonical||claim.paymentKey!==`payment:${expected.id}`||claim.ownerKind!=='control-order'||claim.ownerOrderId!==expected.id)throw Error('fixture_claim_invalid');

      // Order CAS runs first; its trigger alone inserts the global claim.
      if(update(expected,{providerTxnKey:claim.providerTxnKey,providerOrderId,controlCreditKey:claim.paymentKey,updatedAt:'2026-11-02T00:00:01.000Z'})!==1)throw Error('fixture_order_claim_cas');
      await assertClaim(claim);
    },
    assertClaim,
    compareAndSetPaid:async(expected,receipt)=>state.forceCASFailure?false:update(expected,{status:'paid',controlLedgerId:receipt.ledgerId,controlWriterEpoch:receipt.writerEpoch,controlReceiptCreatedAt:receipt.createdAt,updatedAt:'2026-11-02T00:00:02.000Z'})===1,
  };
  const remote=async(input,lookup)=>{
    state.calls.push({input:{...input},lookup});
    if(state.timeout)throw Object.assign(Error('transport_unknown'),{status:503});
    if(state.conflict||input.ledgerInstanceId!=='instance1')throw Object.assign(Error('instance_conflict'),{status:409});
    let receipt=state.receipts.get(input.paymentKey);const replayed=!!receipt;
    if(receipt&&Object.keys(input).some(k=>input[k]!==receipt[k]))throw Object.assign(Error('binding_conflict'),{status:409});
    if(!lookup&&!receipt){receipt={...input,ledgerId:'ledger-'+input.paymentKey.replaceAll(':','-'),writerEpoch:'epoch1',createdAt:'2026-11-02T01:00:00.000Z'};state.receipts.set(input.paymentKey,receipt)}
    const result=receipt?{...receipt,...state.mutate}:null;
    return lookup?{found:!!receipt,receipt:result}:{replayed,receipt:result};
  };
  const deps={transaction:async fn=>{db.exec('BEGIN IMMEDIATE');try{const result=await fn(tx);db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}},credit:input=>remote(input,false),lookup:input=>remote(input,true)};
  const seed=row=>db.prepare('INSERT INTO ControlPaymentOrder('+Object.keys(row).map(q).join(',')+') VALUES('+Object.keys(row).map(()=>'?').join(',')+')').run(...Object.values(row));
  const claimCount=()=>Number(db.prepare('SELECT COUNT(*) AS n FROM PaymentProviderClaim').get().n);
  const close=()=>{db.close();const resolved=fs.realpathSync.native(dir);if(path.dirname(resolved)!==tempRoot||!path.basename(resolved).startsWith('payment-subject-'))throw Error('cleanup ownership');fs.rmSync(resolved,{recursive:true,force:true})};
  return{db,state,deps,seed,read,claimCount,close};
}
test('distinct Go users stay distinct; paid repeat only looks up exact receipt',async()=>{const f=fixture();try{
  f.seed(base());f.seed(base('cpo_b','uidB'));
  assert.equal((await handle(notice(),f.deps)).alreadyPaid,false);await handle(notice('cpo_b','txnB'),f.deps);
  assert.equal(f.state.calls[0].input.recipientUserId,'uidA');assert.equal(f.state.calls[1].input.recipientUserId,'uidB');assert.equal(f.claimCount(),2);
  assert.equal((await handle(notice(),f.deps)).alreadyPaid,true);assert.equal(f.state.calls[2].lookup,true);assert.equal(f.state.receipts.size,2);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name IN ('User','UserWallet','RechargeOrder','Invoice')").get().n,0);
}finally{f.close()}});
test('wrong instance and signed-notice amount/currency/merchant changes cannot mark paid',async()=>{const f=fixture();try{
  f.seed(base());f.seed(base('cpo_b','uidB','instance2'));
  for(const change of [{amountFen:2100},{currency:'USD'},{merchantId:'other'}])await assert.rejects(()=>handle({...notice(),...change},f.deps));
  assert.equal(f.state.calls.length,0);assert.equal(f.claimCount(),0);
  await assert.rejects(()=>handle(notice('cpo_b','txnB'),f.deps),/instance_conflict/);assert.equal(f.read('cpo_b').status,'pending');assert.equal(f.claimCount(),1);
  for(const [key,value] of [['recipientUserId','other'],['ledgerInstanceId','other'],['amountFen',2100],['currency','USD']])assert.throws(()=>f.db.prepare('UPDATE ControlPaymentOrder SET '+q(key)+'=? WHERE id=?').run(value,'cpo_a'),/fixture_immutable/);
}finally{f.close()}});
test('global provider transaction conflicts across local/control and across two control owners',async()=>{const f=fixture();try{
  f.seed(base());f.seed(base('cpo_b','uidB'));const key=JSON.stringify(['wechat','merchant1','localTxn']);
  f.db.prepare('INSERT INTO PaymentProviderClaim VALUES(?,?,?,?)').run(key,'payment:local1','local-order','local1');
  await assert.rejects(()=>handle(notice('cpo_a','localTxn'),f.deps),/UNIQUE|fixture_claim_conflict/);assert.equal(f.state.calls.length,0);assert.equal(f.read('cpo_a').providerTxnKey,null);
  await handle(notice(),f.deps);const calls=f.state.calls.length;await assert.rejects(()=>handle(notice('cpo_b','txnA'),f.deps),/UNIQUE|fixture_claim_conflict/);assert.equal(f.state.calls.length,calls);assert.equal(f.read('cpo_b').providerTxnKey,null);
}finally{f.close()}});
test('global paymentKey and owner unique constraints stop alternate-key occupancy',async()=>{const f=fixture();try{
  f.seed(base());f.db.prepare('INSERT INTO PaymentProviderClaim VALUES(?,?,?,?)').run(JSON.stringify(['wechat','merchant1','oldTxn']),'payment:cpo_a','local-order','fixture-local');
  await assert.rejects(()=>handle(notice(),f.deps),/UNIQUE/);assert.equal(f.state.calls.length,0);assert.equal(f.claimCount(),1);assert.equal(f.read('cpo_a').providerTxnKey,null);
  assert.throws(()=>f.db.prepare('INSERT INTO PaymentProviderClaim VALUES(?,?,?,?)').run('different-provider-key','payment:cpo_a','local-order','different-owner'),/UNIQUE/);
  assert.throws(()=>f.db.prepare('INSERT INTO PaymentProviderClaim VALUES(?,?,?,?)').run('different-provider-key','payment:different','local-order','fixture-local'),/UNIQUE/);
}finally{f.close()}});
test('malformed receipt and final CAS refusal leave pending claim intact',async()=>{const f=fixture();try{
  f.seed(base());f.state.mutate={createdAt:'2026-02-30T01:00:00.000Z'};await assert.rejects(()=>handle(notice(),f.deps),e=>e.status===503);assert.equal(f.read('cpo_a').status,'pending');assert.equal(f.claimCount(),1);
  f.state.mutate=null;f.state.forceCASFailure=true;await assert.rejects(()=>handle(notice(),f.deps),/confirm_conflict/);assert.equal(f.read('cpo_a').status,'pending');assert.equal(f.claimCount(),1);
}finally{f.close()}});
test('order CAS and trigger-generated claim share actual SQLite rollback',async()=>{const f=fixture();try{
  f.seed(base());f.db.exec("CREATE TRIGGER reject_binding BEFORE INSERT ON PaymentProviderClaim WHEN NEW.ownerKind='control-order' BEGIN SELECT RAISE(ABORT,'injected_binding_failure'); END");
  await assert.rejects(()=>handle(notice(),f.deps),/injected_binding_failure/);assert.equal(f.claimCount(),0);assert.equal(f.read('cpo_a').providerTxnKey,null);assert.equal(f.state.calls.length,0);
}finally{f.close()}});
test('stub Go success/local failure retains claim; retry uses identical immutable input',async()=>{const f=fixture();try{
  f.seed(base());f.db.exec("CREATE TRIGGER reject_paid BEFORE UPDATE ON ControlPaymentOrder WHEN NEW.status='paid' BEGIN SELECT RAISE(ABORT,'injected_paid_failure'); END");
  await assert.rejects(()=>handle(notice(),f.deps),/injected_paid_failure/);assert.equal(f.read('cpo_a').status,'pending');assert.equal(f.read('cpo_a').controlWriterEpoch,null);assert.equal(f.claimCount(),1);assert.equal(f.state.receipts.size,1);
  f.db.exec('DROP TRIGGER reject_paid');await handle(notice(),f.deps);assert.equal(f.read('cpo_a').status,'paid');assert.equal(f.state.receipts.size,1);assert.deepEqual(f.state.calls[0].input,f.state.calls[1].input);
}finally{f.close()}});
test('timeout/conflict preserve bound pending order; sandbox never makes a claim',async()=>{const f=fixture();try{
  f.seed(base());await assert.rejects(()=>handle({...notice(),mode:'sandbox'},f.deps),e=>e.status===503);assert.equal(f.claimCount(),0);
  f.state.timeout=true;await assert.rejects(()=>handle(notice(),f.deps),/transport_unknown/);assert.equal(f.claimCount(),1);assert.equal(f.read('cpo_a').status,'pending');
  f.state.timeout=false;f.state.conflict=true;await assert.rejects(()=>handle(notice(),f.deps),/instance_conflict/);assert.equal(f.claimCount(),1);assert.equal(f.read('cpo_a').controlCreditKey,'payment:cpo_a');
}finally{f.close()}});
test('full receipt mismatch and paid metadata replay mismatch fail closed',async()=>{const f=fixture();try{
  f.seed(base());f.state.mutate={recipientUserId:'uidB',recipientSubject:'control:instance1:uidB'};await assert.rejects(()=>handle(notice(),f.deps),/receipt_conflict/);assert.equal(f.read('cpo_a').status,'pending');
  f.state.mutate=null;await handle(notice(),f.deps);
  for(const change of [{ledgerId:'other'},{writerEpoch:'other'},{createdAt:'2026-11-02T02:00:00.000Z'}]){f.state.mutate=change;await assert.rejects(()=>handle(notice(),f.deps),/receipt_conflict/)}
  assert.equal(f.read('cpo_a').controlWriterEpoch,'epoch1');assert.equal(f.claimCount(),1);
}finally{f.close()}});

test('trusted recovery requires a durable claim and reuses the exact frozen input',async()=>{const f=fixture();try{
  f.seed(base());await assert.rejects(()=>recover('cpo_a',f.deps),/claim_missing/);assert.equal(f.state.calls.length,0);
  f.state.timeout=true;await assert.rejects(()=>handle(notice(),f.deps),/transport_unknown/);assert.equal(f.claimCount(),1);
  f.state.timeout=false;await recover('cpo_a',f.deps);assert.equal(f.read('cpo_a').status,'paid');
  assert.deepEqual(f.state.calls[0].input,f.state.calls[1].input);assert.equal(f.state.receipts.size,1);
  await assert.rejects(()=>recover('cpo_a',f.deps),/claim_missing/);
}finally{f.close()}});
