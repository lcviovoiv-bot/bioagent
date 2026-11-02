// Lookup-only staged recovery. This is not wired to an HTTP route or scheduler.
// It never creates a financial claim or calls credit; callers must fence old writers.
import { randomUUID, randomInt } from 'node:crypto';
import { bindRecoveryOperation, leaseRecoveryCase, releaseRecoveryCase } from './recovery-inbox.mjs';

const ident = s => typeof s === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(s);
const tupleFields = ['protocolVersion','ledgerInstanceId','recipientUserId','recipientSubject','paymentKey','amountFen','currency','mode','provider','merchantId','providerTransactionId'];
const receiptFields = [...tupleFields,'ledgerId','writerEpoch','createdAt'];
function readBinding(db,caseId) {
  const c=db.prepare(`SELECT i.*, c.state, c.version, c.leaseToken, c.leaseUntil FROM PaymentRecoveryCase c
    JOIN PaymentNoticeInbox i ON i.provider=c.provider AND i.mode=c.mode AND i.merchantId=c.merchantId AND i.transactionId=c.transactionId WHERE c.id=?`).get(caseId);
  if (!c) throw Error('recovery_case_missing');
  const o=db.prepare('SELECT * FROM ControlPaymentOrder WHERE id=?').get(c.orderId);
  if (!o || !/^cpo_[A-Za-z0-9._-]{1,180}$/.test(o.id) || o.protocolVersion!==2 || !ident(o.ledgerInstanceId) || !ident(o.recipientUserId) || o.recipientSubject!==`control:${o.ledgerInstanceId}:${o.recipientUserId}` ||
      !['wechat','alipay'].includes(c.provider) || (o.channel==='wecom'?'wechat':o.channel)!==c.provider || c.mode!=='live' || o.paymentMode!==c.mode ||
      c.currency!=='CNY' || o.currency!==c.currency || o.quoteVersion!=='CNY_TOPUP_V1' || !Number.isSafeInteger(o.amountFen) || o.amountFen<100 || o.amountFen>5000000 || o.amountFen!==c.amountFen ||
      !ident(o.merchantId) || !ident(o.merchantAppId) || !ident(c.transactionId) || o.merchantId!==c.merchantId || o.merchantAppId!==c.merchantAppId ||
      o.providerOrderId!==c.transactionId || o.providerTxnKey!==JSON.stringify([c.provider,c.merchantId,c.transactionId]) || o.controlCreditKey!==`payment:${o.id}` || !['pending','paid'].includes(o.status)) throw Error('recovery_binding_invalid');
  const claim=db.prepare('SELECT * FROM PaymentProviderClaim WHERE providerTxnKey=? OR paymentKey=? OR (ownerKind=? AND ownerOrderId=?)').all(o.providerTxnKey,o.controlCreditKey,'control-order',o.id);
  if (claim.length!==1 || claim[0].providerTxnKey!==o.providerTxnKey || claim[0].paymentKey!==o.controlCreditKey || claim[0].ownerKind!=='control-order' || claim[0].ownerOrderId!==o.id) throw Error('recovery_claim_invalid');
  if (o.status==='pending' && (o.controlLedgerId!=='' || o.controlWriterEpoch!==null || o.controlReceiptCreatedAt!==null)) throw Error('recovery_partial_receipt');
  const input={protocolVersion:2,ledgerInstanceId:o.ledgerInstanceId,recipientUserId:o.recipientUserId,recipientSubject:o.recipientSubject,paymentKey:o.controlCreditKey,amountFen:o.amountFen,currency:'CNY',mode:'live',provider:c.provider,merchantId:o.merchantId,providerTransactionId:c.transactionId};
  return {caseRow:c,order:o,input};
}
function checkedReceipt(raw,input) {
  if (!raw || typeof raw!=='object' || Array.isArray(raw) || Object.keys(raw).length!==receiptFields.length || receiptFields.some(k=>!Object.hasOwn(raw,k)) || tupleFields.some(k=>raw[k]!==input[k]) || !ident(raw.ledgerId) || !ident(raw.writerEpoch) || typeof raw.createdAt!=='string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(raw.createdAt) || !Number.isFinite(Date.parse(raw.createdAt))) throw Error('recovery_receipt_conflict');
  const [year,month,day,hour,minute,second]=raw.createdAt.slice(0,19).split(/[-T:]/).map(Number);
  const leap=year%4===0 && (year%100!==0 || year%400===0), days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  const offset=/([+-])(\d{2}):(\d{2})$/.exec(raw.createdAt);
  if (year<1 || month<1 || month>12 || day<1 || day>days[month-1] || hour>23 || minute>59 || second>59 || (offset && (Number(offset[2])>23 || Number(offset[3])>59))) throw Error('recovery_receipt_conflict');
  return raw;
}
function finalize(db,lease,initial,receipt,actor,operationId,clock,assertReady) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const now=clock(); if (!Number.isSafeInteger(now) || now<0) throw Error('recovery_clock_invalid');
    assertReady(db);
    const current=readBinding(db,lease.caseId), c=current.caseRow, o=current.order;
    if (c.state!=='leased' || c.version!==lease.version || c.leaseToken!==lease.token || c.leaseUntil<=now || JSON.stringify(o)!==JSON.stringify(initial.order) || JSON.stringify(current.input)!==JSON.stringify(initial.input)) throw Error('recovery_stale_lease');
    checkedReceipt(receipt,current.input);
    if (o.status==='paid') {
      if (o.controlLedgerId!==receipt.ledgerId || o.controlWriterEpoch!==receipt.writerEpoch || o.controlReceiptCreatedAt!==receipt.createdAt) throw Error('recovery_receipt_conflict');
    } else {
      const result=db.prepare("UPDATE ControlPaymentOrder SET status='paid',controlLedgerId=?,controlWriterEpoch=?,controlReceiptCreatedAt=?,updatedAt=? WHERE id=? AND status='pending' AND updatedAt=?").run(receipt.ledgerId,receipt.writerEpoch,receipt.createdAt,new Date(now).toISOString(),o.id,o.updatedAt);
      if (Number(result.changes)!==1) throw Error('recovery_stale_order');
    }
    db.prepare('INSERT INTO PaymentRecoveryReceipt VALUES(?,?,?,?,?,?)').run(lease.caseId,o.id,o.controlCreditKey,o.ledgerInstanceId,receipt.ledgerId,JSON.stringify(receipt));
    const r=db.prepare("UPDATE PaymentRecoveryCase SET state='completed',version=version+1,leaseToken=NULL,leaseUntil=NULL,lastReason='exact_receipt_finalized' WHERE id=? AND version=? AND leaseToken=?").run(lease.caseId,lease.version,lease.token);
    if (Number(r.changes)!==1) throw Error('recovery_stale_lease');
    db.prepare('INSERT INTO PaymentRecoveryAudit VALUES(?,?,?,?,?,?,?)').run(randomUUID(),lease.caseId,`${operationId}:finalize`,actor,'completed','exact_receipt_finalized',now);
    db.exec('COMMIT'); return {state:'completed',alreadyPaid:o.status==='paid',replayed:false};
  } catch(e) { db.exec('ROLLBACK'); throw e; }
}
/** Authorizer must authenticate the separate service principal, not client-supplied actor text. */
export async function recoverControlReceipt({db,caseId,operationId,credential,authorize,lookup,clock,assertReady,leaseMs,maxAttempts,retryDelayMs}) {
  if (typeof authorize!=='function' || typeof lookup!=='function' || typeof clock!=='function' || typeof assertReady!=='function' || typeof operationId!=='string' || !/^[A-Za-z0-9._-]{1,180}$/.test(operationId) || !Number.isSafeInteger(retryDelayMs) || retryDelayMs<0) throw Error('recovery_configuration_invalid');
  const principal=await authorize(credential,'payments.recover');
  if (!principal || typeof principal.actor!=='string' || !/^[A-Za-z0-9._:@-]{1,200}$/.test(principal.actor)) throw Error('recovery_unauthorized');
  const actor=principal.actor;
  assertReady(db);
  bindRecoveryOperation(db,caseId,operationId,actor);
  const prior=db.prepare('SELECT caseId,actor,action FROM PaymentRecoveryAudit WHERE operationId=?').get(`${operationId}:finalize`);
  if (prior) {
    if (prior.caseId!==caseId || prior.actor!==actor || prior.action!=='completed' || !db.prepare("SELECT 1 FROM PaymentRecoveryCase c JOIN PaymentRecoveryReceipt r ON r.caseId=c.id WHERE c.id=? AND c.state='completed'").get(caseId)) throw Error('recovery_operation_conflict');
    return {state:'completed',replayed:true};
  }
  for (const suffix of ['retry','manual','absent','invalid','conflict','exhausted']) {
    const row=db.prepare('SELECT caseId,actor,action,reason FROM PaymentRecoveryAudit WHERE operationId=?').get(`${operationId}:${suffix}`);
    if (row) {
      if (row.caseId!==caseId || row.actor!==actor) throw Error('recovery_operation_conflict');
      return {state:row.action==='pending'?'retry':'dead_letter',reason:row.reason,replayed:true};
    }
  }
  // Every lease acquisition is a separate audited attempt. A crashed worker
  // may reacquire the same operation only after its old lease expires.
  const lease=leaseRecoveryCase(db,caseId,`${operationId}:lease:${randomUUID()}`,actor,clock,leaseMs,maxAttempts,`${operationId}:exhausted`);
  if (lease.state!=='leased') return lease;
  let initial;
  try { initial=readBinding(db,caseId); }
  catch(e) { const now=clock(); releaseRecoveryCase(db,lease,`${operationId}:manual`,actor,clock,'binding_requires_review',now,true); return {state:'dead_letter',reason:'binding_requires_review'}; }
  if (initial.caseRow.state!=='leased' || initial.caseRow.version!==lease.version || initial.caseRow.leaseToken!==lease.token || initial.caseRow.leaseUntil<=clock()) throw Error('recovery_stale_lease');
  let result;
  try { result=await lookup({...initial.input}); }
  catch(e) {
    const now=clock();
    if ([400,401,403,409].includes(e?.status)) {
      releaseRecoveryCase(db,lease,`${operationId}:manual`,actor,clock,'lookup_denied_or_conflict',now,true);
      return {state:'dead_letter',reason:'lookup_denied_or_conflict'};
    }
    const base=Math.min(300000,retryDelayMs * 2**Math.min(lease.attempt-1,20));
    const jitter=base>0 ? randomInt(0,Math.floor(base/4)+1) : 0;
    const outcome=releaseRecoveryCase(db,lease,`${operationId}:retry`,actor,clock,'lookup_unavailable',now+base+jitter);
    return {state:outcome.state==='dead_letter'?'dead_letter':'retry',reason:'lookup_unavailable'};
  }
  if (!result || typeof result!=='object' || Object.keys(result).length!==2 || typeof result.found!=='boolean' || !Object.hasOwn(result,'receipt')) {
    const now=clock(); releaseRecoveryCase(db,lease,`${operationId}:invalid`,actor,clock,'lookup_invalid',now,true); return {state:'dead_letter',reason:'lookup_invalid'};
  }
  if (result.found===false && result.receipt===null) {
    const now=clock(); releaseRecoveryCase(db,lease,`${operationId}:absent`,actor,clock,'receipt_absent_manual_review',now,true); return {state:'dead_letter',reason:'receipt_absent_manual_review'};
  }
  if (result.found!==true) { const now=clock(); releaseRecoveryCase(db,lease,`${operationId}:invalid`,actor,clock,'lookup_invalid',now,true); return {state:'dead_letter',reason:'lookup_invalid'}; }
  try { checkedReceipt(result.receipt,initial.input); }
  catch(e) { const now=clock(); releaseRecoveryCase(db,lease,`${operationId}:conflict`,actor,clock,'receipt_conflict',now,true); return {state:'dead_letter',reason:'receipt_conflict'}; }
  return finalize(db,lease,initial,result.receipt,actor,operationId,clock,assertReady);
}
