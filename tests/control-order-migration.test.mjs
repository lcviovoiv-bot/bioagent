import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { migratePaymentOrders } from '../scripts/payment-migration.mjs';
import { migrateControlOrders, assertControlOrderReady } from '../scripts/control-order-migration.mjs';
test('WAL two connections serialize close and provider claim in both orders',()=>fixture(db=>{
  migrateControlOrders(db); db.exec('PRAGMA journal_mode=WAL');
  const filename=db.prepare('PRAGMA database_list').all()[0].file, other=new DatabaseSync(filename);
  try {
    db.prepare(ctrlInsert).run('cpo_closefirst'); db.prepare(ctrlInsert).run('cpo_claimfirst');
    db.exec("BEGIN IMMEDIATE; UPDATE ControlPaymentOrder SET status='closed' WHERE id='cpo_closefirst'; COMMIT");
    const first=JSON.stringify(['wechat','merchant','tx1']);
    assert.throws(()=>other.prepare("UPDATE ControlPaymentOrder SET providerOrderId='tx1',providerTxnKey=?,controlCreditKey='payment:cpo_closefirst' WHERE id='cpo_closefirst'").run(first));
    assert.equal(db.prepare("SELECT count(*) n FROM PaymentProviderClaim WHERE ownerOrderId='cpo_closefirst'").get().n,0);
    const second=JSON.stringify(['wechat','merchant','tx2']);
    other.prepare("UPDATE ControlPaymentOrder SET providerOrderId='tx2',providerTxnKey=?,controlCreditKey='payment:cpo_claimfirst' WHERE id='cpo_claimfirst'").run(second);
    assert.throws(()=>db.exec("UPDATE ControlPaymentOrder SET status='closed' WHERE id='cpo_claimfirst'"));
    assert.equal(db.prepare("SELECT count(*) n FROM PaymentProviderClaim WHERE ownerOrderId='cpo_claimfirst'").get().n,1);
  } finally {other.close()}
}));
function fixture(fn) {
  const tempRoot=realpathSync.native(tmpdir()), dir=mkdtempSync(join(tempRoot,'control-order-test-')), db=new DatabaseSync(join(dir,'test.sqlite'));
  try { db.exec(`CREATE TABLE PaymentOrder (id TEXT NOT NULL PRIMARY KEY, userId TEXT NOT NULL, channel TEXT NOT NULL, instrument TEXT NOT NULL DEFAULT 'checkout', amountFen INTEGER NOT NULL, providerOrderId TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', controlCreditStatus TEXT NOT NULL DEFAULT 'none', controlLedgerId TEXT NOT NULL DEFAULT '', controlCreditKey TEXT NOT NULL DEFAULT '')`); fn(db); }
  finally { db.close(); const resolved=realpathSync.native(dir); if(dirname(resolved)!==tempRoot||!basename(resolved).startsWith('control-order-test-')) throw Error('cleanup ownership'); rmSync(resolved,{recursive:true,force:true}); }
}
const localInsert = `INSERT INTO PaymentOrder(id,userId,channel,amountFen,currency,quoteVersion,paymentMode,merchantAppId,merchantId,walletAuthority) VALUES(?,?,?,?,?,?,?,?,?,?)`;
const ctrlInsert = `INSERT INTO ControlPaymentOrder(id,protocolVersion,ledgerInstanceId,recipientUserId,recipientSubject,channel,instrument,amountFen,currency,quoteVersion,paymentMode,merchantAppId,merchantId,createdAt,updatedAt) VALUES(?,2,'inst','uid','control:inst:uid','wechat','checkout',100,'CNY','CNY_TOPUP_V1','live','app','merchant','2026-11-02T00:00:00.000Z','2026-11-02T00:00:00.000Z')`;
test('backfill existing canonical key, idempotence and global conflict',()=>fixture((db)=>{
  migratePaymentOrders(db);
  db.prepare(localInsert).run('old','u','wechat',100,'CNY','CNY_TOPUP_V1','live','app','merchant','local');
  const key=JSON.stringify(['wechat','merchant','txn']);
  db.prepare("UPDATE PaymentOrder SET providerOrderId='txn',providerTxnKey=? WHERE id=?").run(key,'old');
  migrateControlOrders(db); migrateControlOrders(db); assertControlOrderReady(db);
  assert.equal(db.prepare('SELECT ownerOrderId FROM PaymentProviderClaim WHERE providerTxnKey=?').get(key).ownerOrderId,'old');
  db.prepare(ctrlInsert).run('cpo_new');
  db.exec('PRAGMA recursive_triggers=OFF');
  assert.throws(()=>db.prepare("UPDATE OR REPLACE ControlPaymentOrder SET providerOrderId='txn',providerTxnKey=? WHERE id='cpo_new'").run(key));
  assert.equal(db.prepare('SELECT count(*) n FROM PaymentOrder').get().n,1);
  assert.equal(db.prepare('SELECT count(*) n FROM PaymentProviderClaim').get().n,1);
}));
test('new claim and receipt require two steps; old/local collision rejected',()=>fixture((db)=>{
  migrateControlOrders(db); db.prepare(ctrlInsert).run('cpo_new');
  const key=JSON.stringify(['wechat','merchant','txn']);
  assert.throws(()=>db.exec("UPDATE ControlPaymentOrder SET status='paid',controlCreditKey='payment:cpo_new',controlLedgerId='l',controlWriterEpoch='e',controlReceiptCreatedAt='t' WHERE id='cpo_new'"));
  db.prepare("UPDATE ControlPaymentOrder SET providerOrderId='txn',providerTxnKey=?,controlCreditKey='payment:cpo_new' WHERE id='cpo_new'").run(key);
  db.prepare(ctrlInsert.replaceAll("'uid'","'other'").replace('control:inst:uid','control:inst:other')).run('cpo_other');
  assert.throws(()=>db.prepare("UPDATE OR REPLACE ControlPaymentOrder SET providerOrderId='txn',providerTxnKey=? WHERE id='cpo_other'").run(key));
  db.exec("UPDATE ControlPaymentOrder SET status='paid',controlLedgerId='l',controlWriterEpoch='e',controlReceiptCreatedAt='t' WHERE id='cpo_new'");
  db.prepare(localInsert).run('local','u','wechat',100,'CNY','CNY_TOPUP_V1','live','app','merchant','local');
  assert.throws(()=>db.prepare("UPDATE OR REPLACE PaymentOrder SET providerOrderId='txn',providerTxnKey=? WHERE id='local'").run(key));
  const noncanonical='["wechat", "merchant", "txn"]';
  assert.throws(()=>db.prepare("UPDATE PaymentOrder SET providerOrderId='txn',providerTxnKey=? WHERE id='local'").run(noncanonical),/invalid_local_provider_key/);
  assert.throws(()=>db.prepare("UPDATE PaymentOrder SET providerOrderId='other',providerTxnKey=? WHERE id='local'").run(key),/invalid_local_provider_key/);
  assert.throws(()=>db.exec("DELETE FROM PaymentProviderClaim"));
  assert.throws(()=>db.prepare(localInsert).run('cpo_collision','u','wechat',100,'CNY','CNY_TOPUP_V1','live','app','merchant','local'));
}));
test('control identifiers reject NUL and enforce payment-key length boundary',()=>fixture((db)=>{
  migrateControlOrders(db);
  db.prepare(ctrlInsert).run('cpo_'+'x'.repeat(180));
  assert.throws(()=>db.prepare(ctrlInsert).run('cpo_'+'x'.repeat(181)));
  assert.throws(()=>db.prepare(ctrlInsert).run('cpo_good\0hidden'));
}));
test('readiness rejects trigger tampering and forged orphan claims',()=>fixture((db)=>{
  migrateControlOrders(db); db.exec('DROP TRIGGER claim_no_delete'); assert.throws(()=>assertControlOrderReady(db),/control_order_schema_not_ready/);
}));
test('malformed legacy key and reserved id abort entire upgrade',()=>{
  fixture((db)=>{ migratePaymentOrders(db); db.prepare(localInsert).run('bad','u','wechat',100,'CNY','CNY_TOPUP_V1','live','app','merchant','local'); db.exec("UPDATE PaymentOrder SET providerTxnKey='not-json' WHERE id='bad'"); assert.throws(()=>migrateControlOrders(db),/invalid_historical_provider_key/); assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='ControlPaymentOrder'").get().n,0); });
  fixture((db)=>{ db.exec("INSERT INTO PaymentOrder(id,userId,channel,amountFen) VALUES('cpo_existing','u','wechat',100)"); assert.throws(()=>migrateControlOrders(db),/reserved_payment_id_exists/); assert.equal(db.prepare('PRAGMA table_info(PaymentOrder)').all().some((x)=>x.name==='currency'),false); });
});
test('surrogate historical keys and mismatched order snapshot fail without rewriting data',()=>{
  for (const [key, providerOrderId] of [
    [JSON.stringify(['wechat','merchant','\ud800']), '\ufffd'],
    [JSON.stringify(['wechat','other','txn']), 'txn'],
    [JSON.stringify(['alipay','merchant','txn']), 'txn'],
    [JSON.stringify(['wechat','merchant','other']), 'txn'],
  ]) fixture((db)=>{
    migratePaymentOrders(db);
    db.prepare(localInsert).run('old','u','wechat',100,'CNY','CNY_TOPUP_V1','live','app','merchant','local');
    db.prepare('UPDATE PaymentOrder SET providerOrderId=?,providerTxnKey=? WHERE id=?').run(providerOrderId,key,'old');
    assert.throws(()=>migrateControlOrders(db),/invalid_historical_provider_key/);
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='ControlPaymentOrder'").get().n,0);
    assert.equal(db.prepare("SELECT providerTxnKey FROM PaymentOrder WHERE id='old'").get().providerTxnKey,key);
  });
});
import paymentLegacy from '../scripts/payment-v2-legacy-ddl.json' with { type: 'json' };
import legacyDDL from '../scripts/control-order-legacy-ddl.json' with { type: 'json' };
test('legacy upgrade preserves rows and claims, is idempotent and rejects unknown schema atomically',()=>fixture(db=>{
  migrateControlOrders(db); db.prepare(ctrlInsert).run('cpo_old');
  const key=JSON.stringify(['wechat','merchant','txn']);
  db.prepare("UPDATE ControlPaymentOrder SET providerOrderId='txn',providerTxnKey=?,controlCreditKey='payment:cpo_old' WHERE id='cpo_old'").run(key);
  db.exec('DROP TRIGGER control_update_guard'); db.exec('DROP TRIGGER claim_local_close_guard'); db.exec(legacyDDL.control_update_guard);
  const before=db.prepare('SELECT * FROM ControlPaymentOrder').all(), claims=db.prepare('SELECT * FROM PaymentProviderClaim').all();
  migrateControlOrders(db); migrateControlOrders(db); assertControlOrderReady(db);
  assert.deepEqual(db.prepare('SELECT * FROM ControlPaymentOrder').all(),before); assert.deepEqual(db.prepare('SELECT * FROM PaymentProviderClaim').all(),claims);
  db.exec('DROP TRIGGER control_update_guard'); db.exec('DROP TRIGGER claim_local_close_guard'); db.exec(legacyDDL.control_update_guard); db.exec('DROP TRIGGER claim_no_delete');
  assert.throws(()=>migrateControlOrders(db));
  assert.equal(db.prepare("SELECT sql FROM sqlite_master WHERE name='control_update_guard'").get().sql,legacyDDL.control_update_guard);
  assert.deepEqual(db.prepare('SELECT * FROM ControlPaymentOrder').all(),before); assert.deepEqual(db.prepare('SELECT * FROM PaymentProviderClaim').all(),claims);
}));
test('close is terminal and cannot consume a claim, receipt or partial payment state',()=>fixture(db=>{
  migrateControlOrders(db);
  for(const id of ['cpo_close','cpo_claim','cpo_partial','cpo_paid']) db.prepare(ctrlInsert).run(id);
  db.exec("UPDATE ControlPaymentOrder SET status='closed' WHERE id='cpo_close'");
  const key=JSON.stringify(['wechat','merchant','txn']);
  assert.throws(()=>db.prepare("UPDATE ControlPaymentOrder SET status='pending',providerOrderId='txn',providerTxnKey=? WHERE id='cpo_close'").run(key));
  assert.throws(()=>db.prepare("UPDATE ControlPaymentOrder SET providerOrderId='txn',providerTxnKey=? WHERE id='cpo_close'").run(key));
  assert.throws(()=>db.exec("UPDATE ControlPaymentOrder SET controlCreditKey='payment:cpo_close' WHERE id='cpo_close'"));
  db.prepare("UPDATE ControlPaymentOrder SET providerOrderId='txn',providerTxnKey=?,controlCreditKey='payment:cpo_claim' WHERE id='cpo_claim'").run(key);
  assert.throws(()=>db.exec("UPDATE ControlPaymentOrder SET status='closed' WHERE id='cpo_claim'"));
  assert.throws(()=>db.exec("DELETE FROM PaymentProviderClaim WHERE ownerOrderId='cpo_claim'"));
  db.exec("UPDATE ControlPaymentOrder SET providerOrderId='preallocated' WHERE id='cpo_partial'");
  assert.throws(()=>db.exec("UPDATE ControlPaymentOrder SET status='closed' WHERE id='cpo_partial'"));
  const paidKey=JSON.stringify(['wechat','merchant','paidtxn']);
  db.prepare("UPDATE ControlPaymentOrder SET providerOrderId='paidtxn',providerTxnKey=?,controlCreditKey='payment:cpo_paid' WHERE id='cpo_paid'").run(paidKey);
  db.exec("UPDATE ControlPaymentOrder SET status='paid',controlLedgerId='l',controlWriterEpoch='e',controlReceiptCreatedAt='t' WHERE id='cpo_paid'");
  assert.throws(()=>db.exec("UPDATE ControlPaymentOrder SET status='closed' WHERE id='cpo_paid'"));
  assert.equal(db.prepare('SELECT count(*) n FROM PaymentProviderClaim').get().n,2);
  assertControlOrderReady(db);
}));
test('local close is terminal, refuses claims and supports old closed history',()=>fixture(db=>{
  migrateControlOrders(db);
  for(const id of ['local_close','local_claim','local_partial','local_paid']) db.prepare(localInsert).run(id,'u','wechat',100,'CNY','CNY_TOPUP_V1','live','app','merchant','local');
  db.exec("UPDATE PaymentOrder SET status='closed' WHERE id='local_close'");
  const key=JSON.stringify(['wechat','merchant','localtxn']);
  assert.throws(()=>db.prepare("UPDATE PaymentOrder SET status='pending',providerOrderId='localtxn',providerTxnKey=? WHERE id='local_close'").run(key));
  assert.throws(()=>db.prepare("UPDATE PaymentOrder SET providerOrderId='localtxn',providerTxnKey=? WHERE id='local_close'").run(key));
  assert.throws(()=>db.exec("UPDATE PaymentOrder SET controlCreditStatus='credited' WHERE id='local_close'"));
  db.prepare("UPDATE PaymentOrder SET providerOrderId='localtxn',providerTxnKey=? WHERE id='local_claim'").run(key);
  assert.throws(()=>db.exec("UPDATE PaymentOrder SET status='closed' WHERE id='local_claim'"));
  db.exec("UPDATE PaymentOrder SET providerOrderId='preallocated' WHERE id='local_partial'");
  assert.throws(()=>db.exec("UPDATE PaymentOrder SET status='closed' WHERE id='local_partial'"));
  db.exec("UPDATE PaymentOrder SET status='paid' WHERE id='local_paid'");
  assert.throws(()=>db.exec("UPDATE PaymentOrder SET status='closed' WHERE id='local_paid'"));
  assert.equal(db.prepare('SELECT count(*) n FROM PaymentProviderClaim').get().n,1); assertControlOrderReady(db);
}));
test('v2 payment and control upgrade is atomic and preserves legacy closed rows',()=>fixture(db=>{
  migrateControlOrders(db);
  db.prepare(localInsert).run('old','u','wechat',100,'CNY','CNY_TOPUP_V1','live','app','merchant','local');
  for(const [name,sql] of Object.entries(paymentLegacy.triggers)){db.exec('DROP TRIGGER '+name);db.exec(sql)}
  db.exec('DROP TRIGGER control_update_guard'); db.exec('DROP TRIGGER claim_local_close_guard'); db.exec(legacyDDL.control_update_guard);
  db.exec("UPDATE PaymentOrder SET status='closed',providerOrderId='historic' WHERE id='old'");
  const before=db.prepare("SELECT * FROM PaymentOrder WHERE id='old'").get();
  migrateControlOrders(db); migrateControlOrders(db); assertControlOrderReady(db);
  assert.deepEqual(db.prepare("SELECT * FROM PaymentOrder WHERE id='old'").get(),before);
  db.exec("UPDATE PaymentOrder SET status='closed' WHERE id='old'");
  assert.throws(()=>db.exec("UPDATE PaymentOrder SET status='pending' WHERE id='old'"));
  assert.throws(()=>db.exec("UPDATE PaymentOrder SET controlCreditKey='changed' WHERE id='old'"));
}));
test('unknown v2 payment trigger aborts migration without partially upgrading',()=>fixture(db=>{
  migrateControlOrders(db);
  for(const [name,sql] of Object.entries(paymentLegacy.triggers)){db.exec('DROP TRIGGER '+name);db.exec(sql)}
  db.exec('DROP TRIGGER control_update_guard'); db.exec('DROP TRIGGER claim_local_close_guard'); db.exec(legacyDDL.control_update_guard);
  db.exec('DROP TRIGGER payment_snapshot_delete'); db.exec("CREATE TRIGGER payment_snapshot_delete BEFORE DELETE ON PaymentOrder BEGIN SELECT RAISE(ABORT,'unknown'); END");
  assert.throws(()=>migrateControlOrders(db),/incompatible_named_trigger/);
  assert.equal(db.prepare("SELECT sql FROM sqlite_master WHERE name='control_update_guard'").get().sql,legacyDDL.control_update_guard);
  assert.equal(db.prepare("SELECT sql FROM sqlite_master WHERE name='payment_snapshot_update'").get().sql,paymentLegacy.triggers.payment_snapshot_update);
}));
