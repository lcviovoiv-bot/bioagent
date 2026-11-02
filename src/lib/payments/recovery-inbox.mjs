// Staged storage primitive only: no route, scheduler, provider ACK or credit is enabled.
// Caller owns authentication, evidence protection, and the exclusive SQLite connection.
import { randomUUID } from 'node:crypto';

export const paymentInboxDDL = [
  `CREATE TABLE PaymentNoticeInbox (
    provider TEXT NOT NULL, mode TEXT NOT NULL, merchantId TEXT NOT NULL, transactionId TEXT NOT NULL,
    orderId TEXT NOT NULL, merchantAppId TEXT NOT NULL, amountFen INTEGER NOT NULL, currency TEXT NOT NULL,
    keyVersion TEXT NOT NULL, evidenceRef TEXT NOT NULL, receivedAt TEXT NOT NULL,
    PRIMARY KEY(provider, mode, merchantId, transactionId))`,
  `CREATE TABLE PaymentRecoveryCase (
    id TEXT PRIMARY KEY NOT NULL, provider TEXT NOT NULL, mode TEXT NOT NULL, merchantId TEXT NOT NULL, transactionId TEXT NOT NULL,
    state TEXT NOT NULL, version INTEGER NOT NULL, leaseToken TEXT, leaseUntil INTEGER, attempts INTEGER NOT NULL,
    nextAttemptAt INTEGER NOT NULL, deadline INTEGER NOT NULL, lastReason TEXT NOT NULL,
    UNIQUE(provider, mode, merchantId, transactionId),
    FOREIGN KEY(provider,mode,merchantId,transactionId) REFERENCES PaymentNoticeInbox(provider,mode,merchantId,transactionId))`,
  `CREATE TABLE PaymentRecoveryAudit (id TEXT PRIMARY KEY NOT NULL, caseId TEXT NOT NULL, operationId TEXT NOT NULL UNIQUE,
    actor TEXT NOT NULL, action TEXT NOT NULL, reason TEXT NOT NULL, at INTEGER NOT NULL,
    FOREIGN KEY(caseId) REFERENCES PaymentRecoveryCase(id))`,
  `CREATE TABLE PaymentNoticeConflict (operationId TEXT PRIMARY KEY NOT NULL, caseId TEXT NOT NULL, orderId TEXT NOT NULL,
    merchantAppId TEXT NOT NULL, amountFen INTEGER NOT NULL, currency TEXT NOT NULL, keyVersion TEXT NOT NULL,
    evidenceRef TEXT NOT NULL, receivedAt INTEGER NOT NULL, FOREIGN KEY(caseId) REFERENCES PaymentRecoveryCase(id))`,
  `CREATE TABLE PaymentRecoveryReceipt (caseId TEXT PRIMARY KEY NOT NULL, orderId TEXT NOT NULL UNIQUE, paymentKey TEXT NOT NULL UNIQUE,
    ledgerInstanceId TEXT NOT NULL, ledgerId TEXT NOT NULL, receiptJson TEXT NOT NULL, UNIQUE(ledgerInstanceId,ledgerId),
    FOREIGN KEY(caseId) REFERENCES PaymentRecoveryCase(id))`,
  `CREATE TABLE PaymentRecoveryOperation (operationId TEXT PRIMARY KEY NOT NULL, caseId TEXT NOT NULL, actor TEXT NOT NULL,
    FOREIGN KEY(caseId) REFERENCES PaymentRecoveryCase(id))`,
  `CREATE TABLE PaymentEncryptedEvidence (id TEXT PRIMARY KEY NOT NULL, keyId TEXT NOT NULL, channel TEXT NOT NULL, nonce BLOB NOT NULL,
    ciphertext BLOB NOT NULL, tag BLOB NOT NULL, receivedAt INTEGER NOT NULL)`,
  `CREATE TABLE PaymentEvidenceKey (keyId TEXT PRIMARY KEY NOT NULL, verifier TEXT NOT NULL)`,
  `CREATE TABLE PaymentEvidenceLink (evidenceId TEXT PRIMARY KEY NOT NULL, caseId TEXT NOT NULL,
    FOREIGN KEY(evidenceId) REFERENCES PaymentEncryptedEvidence(id), FOREIGN KEY(caseId) REFERENCES PaymentRecoveryCase(id))`,
  `CREATE TRIGGER payment_inbox_no_update BEFORE UPDATE ON PaymentNoticeInbox BEGIN SELECT RAISE(ABORT,'payment_inbox_immutable'); END`,
  `CREATE TRIGGER payment_inbox_no_delete BEFORE DELETE ON PaymentNoticeInbox BEGIN SELECT RAISE(ABORT,'payment_inbox_immutable'); END`,
  `CREATE TRIGGER payment_inbox_no_replace BEFORE INSERT ON PaymentNoticeInbox WHEN EXISTS(SELECT 1 FROM PaymentNoticeInbox WHERE provider=NEW.provider AND mode=NEW.mode AND merchantId=NEW.merchantId AND transactionId=NEW.transactionId) BEGIN SELECT RAISE(ABORT,'payment_inbox_immutable'); END`,
  `CREATE TRIGGER payment_audit_no_update BEFORE UPDATE ON PaymentRecoveryAudit BEGIN SELECT RAISE(ABORT,'payment_audit_immutable'); END`,
  `CREATE TRIGGER payment_audit_no_delete BEFORE DELETE ON PaymentRecoveryAudit BEGIN SELECT RAISE(ABORT,'payment_audit_immutable'); END`,
  `CREATE TRIGGER payment_audit_no_replace BEFORE INSERT ON PaymentRecoveryAudit WHEN EXISTS(SELECT 1 FROM PaymentRecoveryAudit WHERE id=NEW.id OR operationId=NEW.operationId) BEGIN SELECT RAISE(ABORT,'payment_audit_immutable'); END`,
  `CREATE TRIGGER payment_conflict_no_update BEFORE UPDATE ON PaymentNoticeConflict BEGIN SELECT RAISE(ABORT,'payment_conflict_immutable'); END`,
  `CREATE TRIGGER payment_conflict_no_delete BEFORE DELETE ON PaymentNoticeConflict BEGIN SELECT RAISE(ABORT,'payment_conflict_immutable'); END`,
  `CREATE TRIGGER payment_conflict_no_replace BEFORE INSERT ON PaymentNoticeConflict WHEN EXISTS(SELECT 1 FROM PaymentNoticeConflict WHERE operationId=NEW.operationId) BEGIN SELECT RAISE(ABORT,'payment_conflict_immutable'); END`,
  `CREATE TRIGGER payment_receipt_no_update BEFORE UPDATE ON PaymentRecoveryReceipt BEGIN SELECT RAISE(ABORT,'payment_receipt_immutable'); END`,
  `CREATE TRIGGER payment_receipt_no_delete BEFORE DELETE ON PaymentRecoveryReceipt BEGIN SELECT RAISE(ABORT,'payment_receipt_immutable'); END`,
  `CREATE TRIGGER payment_receipt_no_replace BEFORE INSERT ON PaymentRecoveryReceipt WHEN EXISTS(SELECT 1 FROM PaymentRecoveryReceipt WHERE caseId=NEW.caseId OR orderId=NEW.orderId OR paymentKey=NEW.paymentKey OR (ledgerInstanceId=NEW.ledgerInstanceId AND ledgerId=NEW.ledgerId)) BEGIN SELECT RAISE(ABORT,'payment_receipt_immutable'); END`,
  `CREATE TRIGGER payment_operation_no_update BEFORE UPDATE ON PaymentRecoveryOperation BEGIN SELECT RAISE(ABORT,'payment_operation_immutable'); END`,
  `CREATE TRIGGER payment_operation_no_delete BEFORE DELETE ON PaymentRecoveryOperation BEGIN SELECT RAISE(ABORT,'payment_operation_immutable'); END`,
  `CREATE TRIGGER payment_operation_no_replace BEFORE INSERT ON PaymentRecoveryOperation WHEN EXISTS(SELECT 1 FROM PaymentRecoveryOperation WHERE operationId=NEW.operationId) BEGIN SELECT RAISE(ABORT,'payment_operation_immutable'); END`,
  `CREATE TRIGGER payment_evidence_no_update BEFORE UPDATE ON PaymentEncryptedEvidence BEGIN SELECT RAISE(ABORT,'payment_evidence_immutable'); END`,
  `CREATE TRIGGER payment_evidence_no_delete BEFORE DELETE ON PaymentEncryptedEvidence BEGIN SELECT RAISE(ABORT,'payment_evidence_immutable'); END`,
  `CREATE TRIGGER payment_evidence_no_replace BEFORE INSERT ON PaymentEncryptedEvidence WHEN EXISTS(SELECT 1 FROM PaymentEncryptedEvidence WHERE id=NEW.id) BEGIN SELECT RAISE(ABORT,'payment_evidence_immutable'); END`,
  `CREATE TRIGGER payment_evidence_key_no_update BEFORE UPDATE ON PaymentEvidenceKey BEGIN SELECT RAISE(ABORT,'payment_evidence_key_immutable'); END`,
  `CREATE TRIGGER payment_evidence_key_no_delete BEFORE DELETE ON PaymentEvidenceKey BEGIN SELECT RAISE(ABORT,'payment_evidence_key_immutable'); END`,
  `CREATE TRIGGER payment_evidence_key_no_replace BEFORE INSERT ON PaymentEvidenceKey WHEN EXISTS(SELECT 1 FROM PaymentEvidenceKey WHERE keyId=NEW.keyId) BEGIN SELECT RAISE(ABORT,'payment_evidence_key_immutable'); END`,
  `CREATE TRIGGER payment_evidence_link_no_update BEFORE UPDATE ON PaymentEvidenceLink BEGIN SELECT RAISE(ABORT,'payment_evidence_link_immutable'); END`,
  `CREATE TRIGGER payment_evidence_link_no_delete BEFORE DELETE ON PaymentEvidenceLink BEGIN SELECT RAISE(ABORT,'payment_evidence_link_immutable'); END`,
  `CREATE TRIGGER payment_evidence_link_no_replace BEFORE INSERT ON PaymentEvidenceLink WHEN EXISTS(SELECT 1 FROM PaymentEvidenceLink WHERE evidenceId=NEW.evidenceId) BEGIN SELECT RAISE(ABORT,'payment_evidence_link_immutable'); END`,
  `CREATE TRIGGER payment_case_no_delete BEFORE DELETE ON PaymentRecoveryCase BEGIN SELECT RAISE(ABORT,'payment_case_immutable'); END`,
  `CREATE TRIGGER payment_case_identity BEFORE UPDATE ON PaymentRecoveryCase WHEN NEW.id IS NOT OLD.id OR NEW.provider IS NOT OLD.provider OR NEW.mode IS NOT OLD.mode OR NEW.merchantId IS NOT OLD.merchantId OR NEW.transactionId IS NOT OLD.transactionId OR NEW.deadline IS NOT OLD.deadline BEGIN SELECT RAISE(ABORT,'payment_case_immutable'); END`,
  `CREATE TRIGGER payment_case_no_replace BEFORE INSERT ON PaymentRecoveryCase WHEN EXISTS(SELECT 1 FROM PaymentRecoveryCase WHERE id=NEW.id OR (provider=NEW.provider AND mode=NEW.mode AND merchantId=NEW.merchantId AND transactionId=NEW.transactionId)) BEGIN SELECT RAISE(ABORT,'payment_case_immutable'); END`,
];
const text = (v) => typeof v === 'string' && v.length > 0 && v.length <= 512 && v === v.trim() && !/[\x00-\x1f\x7f]/.test(v);
const ms = (v) => Number.isSafeInteger(v) && v >= 0;
function transact(db, fn) { db.exec('BEGIN IMMEDIATE'); try { const out = fn(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } }
function audit(db, caseId, operationId, actor, action, reason, now) {
  if (![operationId, actor, reason].every(text) || !ms(now)) throw Error('invalid_recovery_audit');
  db.prepare('INSERT INTO PaymentRecoveryAudit VALUES(?,?,?,?,?,?,?)').run(randomUUID(),caseId,operationId,actor,action,reason,now);
}
export function installPaymentInbox(db) {
  if (db.prepare('PRAGMA foreign_keys').get().foreign_keys !== 1) throw Error('foreign_keys_required');
  transact(db, () => {
    // Explicit installation is intentionally offline and must never overwrite unknown objects.
    for (const sql of paymentInboxDDL) db.exec(sql);
  });
}
/** Check every expected definition, including triggers; never repair at runtime. */
export function assertPaymentInboxReady(db, definitions=paymentInboxDDL) {
  if (db.prepare('PRAGMA foreign_keys').get().foreign_keys !== 1) throw Error('foreign_keys_required');
  for (const sql of definitions) {
    const match=/^CREATE (TABLE|TRIGGER) ([A-Za-z0-9_]+)/.exec(sql);
    if (!match) throw Error('payment_inbox_definition_invalid');
    const row=db.prepare('SELECT sql FROM sqlite_master WHERE type=? AND name=?').get(match[1].toLowerCase(),match[2]);
    if (!row || row.sql.trim().replace(/;$/,'')!==sql.trim().replace(/;$/,'')) throw Error('payment_inbox_schema_not_ready');
  }
  const objects=definitions.map(sql=>/^CREATE (TABLE|TRIGGER) ([A-Za-z0-9_]+)/.exec(sql));
  const tables=objects.filter(x=>x[1]==='TABLE').map(x=>x[2]);
  const triggers=new Set(objects.filter(x=>x[1]==='TRIGGER').map(x=>x[2]));
  for (const table of tables) {
    for (const row of db.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name=?").all(table))
      if (!triggers.has(row.name)) throw Error('payment_inbox_schema_not_ready');
    // All supported indexes are created implicitly by the checked table DDL.
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL LIMIT 1").get(table)) throw Error('payment_inbox_schema_not_ready');
  }
}
export function bindRecoveryOperation(db,caseId,operationId,actor) {
  if (![caseId,operationId,actor].every(text)) throw Error('invalid_recovery_operation');
  return transact(db,()=>{
    const prior=db.prepare('SELECT caseId,actor FROM PaymentRecoveryOperation WHERE operationId=?').get(operationId);
    if (prior) { if (prior.caseId!==caseId || prior.actor!==actor) throw Error('recovery_operation_conflict'); return; }
    db.prepare('INSERT INTO PaymentRecoveryOperation VALUES(?,?,?)').run(operationId,caseId,actor);
  });
}
export function acceptVerifiedNotice(db, input, now, deadline, operationId, actor) {
  return transact(db, () => acceptVerifiedNoticeInTransaction(db,input,now,deadline,operationId,actor));
}
/** Caller must own a write transaction that also persists authenticated evidence. */
export function acceptVerifiedNoticeInTransaction(db, input, now, deadline, operationId, actor) {
  const provider = input.provider === 'wecom' ? 'wechat' : input.provider;
  if (!['wechat','alipay'].includes(provider) || !['live','sandbox'].includes(input.mode) ||
      ![input.merchantId,input.transactionId,input.orderId,input.merchantAppId,input.keyVersion,input.evidenceRef].every(text) ||
      !Number.isSafeInteger(input.amountFen) || input.amountFen <= 0 || input.currency !== 'CNY' || !ms(now) || !ms(deadline) || deadline <= now)
    throw Error('invalid_verified_notice');
  const key = [provider,input.mode,input.merchantId,input.transactionId];
  {
    const existing = db.prepare('SELECT * FROM PaymentNoticeInbox WHERE provider=? AND mode=? AND merchantId=? AND transactionId=?').get(...key);
    if (existing) {
      const c = db.prepare('SELECT id FROM PaymentRecoveryCase WHERE provider=? AND mode=? AND merchantId=? AND transactionId=?').get(...key);
      if (!c) throw Error('payment_case_missing');
      const conflict = Object.entries({orderId:input.orderId,merchantAppId:input.merchantAppId,amountFen:input.amountFen,currency:input.currency}).some(([k,v]) => existing[k] !== v);
      if (conflict) {
        db.prepare('INSERT INTO PaymentNoticeConflict VALUES(?,?,?,?,?,?,?,?,?)').run(operationId,c.id,input.orderId,input.merchantAppId,input.amountFen,input.currency,input.keyVersion,input.evidenceRef,now);
        db.prepare("UPDATE PaymentRecoveryCase SET state='conflict',version=version+1,leaseToken=NULL,leaseUntil=NULL,lastReason='verified_notice_conflict' WHERE id=?").run(c.id);
        audit(db,c.id,operationId,actor,'conflict','verified_notice_conflict',now);
        return {caseId:c.id, duplicate:false, conflict:true};
      }
      return {caseId:c.id, duplicate:true};
    }
    const id = randomUUID();
    db.prepare('INSERT INTO PaymentNoticeInbox VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(...key,input.orderId,input.merchantAppId,input.amountFen,input.currency,input.keyVersion,input.evidenceRef,new Date(now).toISOString());
    db.prepare('INSERT INTO PaymentRecoveryCase VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,...key,'pending',0,null,null,0,now,deadline,'awaiting_reconciliation');
    audit(db,id,operationId,actor,'accepted','verified_notice_quarantined',now);
    return {caseId:id, duplicate:false};
  }
}
export function leaseRecoveryCase(db, caseId, operationId, actor, now, leaseMs, maxAttempts, exhaustedOperationId=operationId) {
  const getNow=typeof now==='function'?now:()=>now;
  if (![caseId,operationId,actor].every(text) || !ms(leaseMs) || leaseMs < 1 || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1) throw Error('invalid_lease');
  return transact(db, () => {
    const now=getNow(); if (!ms(now) || !ms(now+leaseMs)) throw Error('invalid_lease');
    const row = db.prepare('SELECT * FROM PaymentRecoveryCase WHERE id=?').get(caseId);
    if (!row) throw Error('case_not_found');
    if (!(row.state === 'pending' || (row.state === 'leased' && row.leaseUntil <= now)) || row.nextAttemptAt > now) throw Error('case_not_available');
    if (now >= row.deadline || row.attempts >= maxAttempts) {
      db.prepare("UPDATE PaymentRecoveryCase SET state='dead_letter',version=version+1,leaseToken=NULL,leaseUntil=NULL,lastReason='retry_exhausted' WHERE id=? AND version=?").run(caseId,row.version);
      audit(db,caseId,exhaustedOperationId,actor,'dead_letter','retry_exhausted',now); return {state:'dead_letter',reason:'retry_exhausted'};
    }
    const token = randomUUID(), version = row.version + 1, leaseUntil = Math.min(now+leaseMs, row.deadline);
    const result = db.prepare("UPDATE PaymentRecoveryCase SET state='leased',version=?,leaseToken=?,leaseUntil=?,attempts=attempts+1 WHERE id=? AND version=?").run(version,token,leaseUntil,caseId,row.version);
    if (Number(result.changes) !== 1) throw Error('lease_conflict');
    audit(db,caseId,operationId,actor,'leased','reconciliation',now);
    return {state:'leased',caseId,token,version,leaseUntil,attempt:row.attempts+1};
  });
}
export function releaseRecoveryCase(db, lease, operationId, actor, now, reason, retryAt, permanent=false) {
  const getNow=typeof now==='function'?now:()=>now;
  if (![lease?.caseId,lease?.token,operationId,actor,reason].every(text) || !ms(lease.version) || !ms(retryAt) || typeof permanent !== 'boolean') throw Error('invalid_release');
  return transact(db, () => {
    const now=getNow(); if (!ms(now)) throw Error('invalid_release');
    const row = db.prepare('SELECT * FROM PaymentRecoveryCase WHERE id=?').get(lease.caseId);
    if (!row || row.state !== 'leased' || row.version !== lease.version || row.leaseToken !== lease.token || row.leaseUntil <= now) throw Error('stale_lease');
    const nextAt=permanent?now:Math.max(now,retryAt);
    const state = permanent || nextAt >= row.deadline ? 'dead_letter' : 'pending';
    const result = db.prepare('UPDATE PaymentRecoveryCase SET state=?,version=version+1,leaseToken=NULL,leaseUntil=NULL,nextAttemptAt=?,lastReason=? WHERE id=? AND version=? AND leaseToken=?').run(state,nextAt,reason,lease.caseId,lease.version,lease.token);
    if (Number(result.changes) !== 1) throw Error('stale_lease');
    audit(db,lease.caseId,operationId,actor,state,reason,now); return {state};
  });
}
