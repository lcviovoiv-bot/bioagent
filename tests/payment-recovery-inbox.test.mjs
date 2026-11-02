import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installPaymentInbox, acceptVerifiedNotice, leaseRecoveryCase, releaseRecoveryCase } from '../src/lib/payments/recovery-inbox.mjs';
const notice = {provider:'wecom',mode:'live',merchantId:'merchant',transactionId:'transaction',orderId:'order',merchantAppId:'app',amountFen:100,currency:'CNY',keyVersion:'key-v1',evidenceRef:'restricted:fixture'};
function fixture(fn) {
  const dir=mkdtempSync(join(tmpdir(),'payment-inbox-')), file=join(dir,'store.sqlite');
  let db=new DatabaseSync(file); db.exec('PRAGMA foreign_keys=ON');
  try { installPaymentInbox(db); fn({get db(){return db}, restart(){db.close(); db=new DatabaseSync(file); db.exec('PRAGMA foreign_keys=ON')}}); }
  finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
}
test('verified notice is durable, canonical, idempotent and conflicting amounts are rejected',()=>fixture(f=>{
  const first=acceptVerifiedNotice(f.db,notice,1000,10000,'accept-1','verifier');
  f.restart();
  assert.equal(acceptVerifiedNotice(f.db,{...notice,provider:'wechat',keyVersion:'rotated',evidenceRef:'restricted:retry'},1100,11000,'accept-2','verifier').caseId,first.caseId);
  assert.throws(()=>acceptVerifiedNotice(f.db,{...notice,currency:'USD'},1100,11000,'accept-x','verifier'));
  assert.equal(f.db.prepare('SELECT count(*) n FROM PaymentNoticeInbox').get().n,1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM PaymentRecoveryAudit').get().n,1);
  assert.throws(()=>f.db.exec("UPDATE PaymentNoticeInbox SET amountFen=1"),/immutable/);
  assert.throws(()=>f.db.exec('DELETE FROM PaymentNoticeInbox'),/immutable/);
  assert.throws(()=>f.db.exec('INSERT OR REPLACE INTO PaymentNoticeInbox SELECT * FROM PaymentNoticeInbox'),/immutable/);
}));
test('conflicting verified notice retains its evidence and fences an active lease',()=>fixture(f=>{
  const {caseId}=acceptVerifiedNotice(f.db,notice,1000,10000,'accept','verifier');
  const lease=leaseRecoveryCase(f.db,caseId,'lease','worker',1001,1000,3);
  const result=acceptVerifiedNotice(f.db,{...notice,amountFen:101,evidenceRef:'restricted:conflict'},1002,10000,'conflict','verifier');
  assert.equal(result.conflict,true);
  assert.equal(f.db.prepare('SELECT evidenceRef FROM PaymentNoticeConflict').get().evidenceRef,'restricted:conflict');
  assert.equal(f.db.prepare('SELECT state FROM PaymentRecoveryCase').get().state,'conflict');
  assert.throws(()=>releaseRecoveryCase(f.db,lease,'release','worker',1003,'retry',1100),/stale_lease/);
  assert.throws(()=>leaseRecoveryCase(f.db,caseId,'again','worker',1004,100,3),/not_available/);
  assert.throws(()=>f.db.exec('DELETE FROM PaymentNoticeConflict'),/immutable/);
}));
test('leases survive restart and expired or superseded workers cannot mutate cases',()=>fixture(f=>{
  const {caseId}=acceptVerifiedNotice(f.db,notice,1000,10000,'accept','verifier');
  const first=leaseRecoveryCase(f.db,caseId,'lease-1','worker',1000,100,3);
  assert.throws(()=>leaseRecoveryCase(f.db,caseId,'lease-busy','worker',1050,100,3),/not_available/);
  f.restart();
  const second=leaseRecoveryCase(f.db,caseId,'lease-2','worker',1100,100,3);
  assert.notEqual(first.token,second.token);
  assert.throws(()=>releaseRecoveryCase(f.db,first,'stale','worker',1101,'retry',1150),/stale_lease/);
  assert.equal(releaseRecoveryCase(f.db,second,'release','worker',1101,'lookup_timeout',1150).state,'pending');
  assert.throws(()=>leaseRecoveryCase(f.db,caseId,'early','worker',1149,100,3),/not_available/);
  const third=leaseRecoveryCase(f.db,caseId,'lease-3','worker',1150,100,3);
  assert.equal(releaseRecoveryCase(f.db,third,'conflict','worker',1151,'tuple_mismatch',1151,true).state,'dead_letter');
  assert.throws(()=>leaseRecoveryCase(f.db,caseId,'dead','worker',1200,100,3),/not_available/);
}));
test('audit collisions roll back case changes and deadline exhaustion retains notice',()=>fixture(f=>{
  const {caseId}=acceptVerifiedNotice(f.db,notice,1000,1200,'accept','verifier');
  assert.throws(()=>leaseRecoveryCase(f.db,caseId,'accept','worker',1000,100,3),/immutable/);
  assert.equal(f.db.prepare('SELECT state FROM PaymentRecoveryCase').get().state,'pending');
  assert.equal(leaseRecoveryCase(f.db,caseId,'expired','worker',1200,100,3).state,'dead_letter');
  assert.equal(f.db.prepare('SELECT count(*) n FROM PaymentNoticeInbox').get().n,1);
}));
test('a lease cannot delay the absolute deadline',()=>fixture(f=>{
  const {caseId}=acceptVerifiedNotice(f.db,notice,1000,1200,'accept','verifier');
  const lease=leaseRecoveryCase(f.db,caseId,'lease','worker',1000,5000,3);
  assert.equal(lease.leaseUntil,1200);
  assert.throws(()=>releaseRecoveryCase(f.db,lease,'late','worker',1200,'retry',1200),/stale_lease/);
  assert.equal(leaseRecoveryCase(f.db,caseId,'expired','worker',1200,1,3).state,'dead_letter');
}));
