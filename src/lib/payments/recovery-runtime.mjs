// Runtime admission of an already cryptographically verified live notification.
// Never sends provider ACK or credits a wallet. Requires offline schema installation.
import { createCipheriv, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { realpathSync, lstatSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { acceptVerifiedNoticeInTransaction, assertPaymentInboxReady } from './recovery-inbox.mjs';

const allowedHeaders=['wechatpay-timestamp','wechatpay-nonce','wechatpay-signature','wechatpay-serial','content-type'];
function evidenceConfig(env) {
  const keyId=env.PAYMENT_EVIDENCE_KEY_ID, encoded=env.PAYMENT_EVIDENCE_KEY_BASE64;
  if (typeof keyId!=='string' || !/^[A-Za-z0-9._-]{1,100}$/.test(keyId) || typeof encoded!=='string' || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) throw Error('payment_evidence_configuration_invalid');
  const key=Buffer.from(encoded,'base64');
  if (key.length!==32 || key.toString('base64')!==encoded) throw Error('payment_evidence_configuration_invalid');
  return {keyId,key};
}
export async function openPaymentRecoveryDatabase(prisma,env=process.env) {
  if (env.VERCEL==='1' || env.VERCEL_ENV) throw Error('payment_recovery_ephemeral_runtime');
  const configured=env.PAYMENT_RECOVERY_DB_PATH;
  if (typeof configured!=='string' || !isAbsolute(configured) || !lstatSync(configured).isFile()) throw Error('payment_recovery_database_invalid');
  const path=realpathSync(configured), rows=await prisma.$queryRawUnsafe('PRAGMA database_list');
  const main=Array.isArray(rows)?rows.filter(x=>x.name==='main'):[];
  if (main.length!==1 || typeof main[0].file!=='string' || !main[0].file || realpathSync(main[0].file)!==path) throw Error('payment_recovery_database_mismatch');
  const db=new DatabaseSync(path,{readOnly:false});
  try { db.exec('PRAGMA foreign_keys=ON');db.exec('PRAGMA synchronous=FULL');db.exec('PRAGMA busy_timeout=3000');return db; }
  catch(e) { db.close();throw e; }
}
export async function persistVerifiedPaymentNotice({prisma,verified,rawBody,headers,env=process.env,clock=()=>Date.now()}) {
  const {keyId,key}=evidenceConfig(env);
  if (!verified || verified.mode!=='live' || verified.currency!=='CNY' || !['wechat','wecom','alipay'].includes(verified.channel) || !/^sha256:[a-f0-9]{64}$/.test(verified.verifiedKeyVersion) || typeof rawBody!=='string' || Buffer.byteLength(rawBody,'utf8')>131072) throw Error('payment_verified_notice_invalid');
  const captured={};
  for (const name of allowedHeaders) { const value=headers.get(name); if (value!==null) { if (value.length>4096) throw Error('payment_evidence_headers_invalid'); captured[name]=value; } }
  const plain=Buffer.from(JSON.stringify({version:1,channel:verified.channel,rawBody,headers:captured}),'utf8');
  const db=await openPaymentRecoveryDatabase(prisma,env);
  try {
    const now=clock(); if (!Number.isSafeInteger(now) || now<0 || !Number.isSafeInteger(now+86400000)) throw Error('payment_recovery_clock_invalid');
    const keyVerifier=createHmac('sha256',key).update('payment-evidence-key-check-v1').digest('hex');
    // Deduplicate by verified business identity, not unsigned headers or raw
    // encoding: a replay can vary those while preserving a valid signature.
    const canonical=JSON.stringify([verified.channel==='wecom'?'wechat':verified.channel,verified.mode,verified.merchantId,verified.providerOrderId,verified.orderId,verified.merchantAppId,verified.amountFen,verified.currency]);
    const id=createHmac('sha256',key).update('payment-evidence-identity-v1\0').update(keyId).update('\0').update(canonical).digest('hex');
    const nonce=randomBytes(12),aad=Buffer.from(`payment-evidence-v1:${keyId}:${id}:${verified.channel}`,'utf8');
    const cipher=createCipheriv('aes-256-gcm',key,nonce);cipher.setAAD(aad);
    const ciphertext=Buffer.concat([cipher.update(plain),cipher.final()]),tag=cipher.getAuthTag();
    db.exec('BEGIN IMMEDIATE');
    try {
      assertPaymentInboxReady(db);
      const priorKey=db.prepare('SELECT verifier FROM PaymentEvidenceKey WHERE keyId=?').get(keyId);
      if (priorKey) {
        const saved=Buffer.from(priorKey.verifier,'utf8'),expected=Buffer.from(keyVerifier,'utf8');
        if (saved.length!==expected.length || !timingSafeEqual(saved,expected)) throw Error('payment_evidence_key_id_conflict');
      } else db.prepare('INSERT INTO PaymentEvidenceKey VALUES(?,?)').run(keyId,keyVerifier);
      const previous=db.prepare('SELECT l.caseId,c.state FROM PaymentEncryptedEvidence e JOIN PaymentEvidenceLink l ON l.evidenceId=e.id JOIN PaymentRecoveryCase c ON c.id=l.caseId WHERE e.id=?').get(id);
      if (previous) {db.exec('COMMIT');return {caseId:previous.caseId,conflict:previous.state==='conflict',duplicate:true};}
      db.prepare('INSERT INTO PaymentEncryptedEvidence VALUES(?,?,?,?,?,?,?)').run(id,keyId,verified.channel,nonce,ciphertext,tag,now);
      const input={provider:verified.channel,mode:'live',merchantId:verified.merchantId,transactionId:verified.providerOrderId,orderId:verified.orderId,merchantAppId:verified.merchantAppId,amountFen:verified.amountFen,currency:verified.currency,keyVersion:verified.verifiedKeyVersion,evidenceRef:`sqlite-evidence:${id}`};
      const result=acceptVerifiedNoticeInTransaction(db,input,now,now+86400000,`callback:${randomUUID()}`,'verified-callback');
      db.prepare('INSERT INTO PaymentEvidenceLink VALUES(?,?)').run(id,result.caseId);
      db.exec('COMMIT');return {caseId:result.caseId,conflict:result.conflict===true};
    } catch(e) { db.exec('ROLLBACK');throw e; }
  } finally {key.fill(0);plain.fill(0);db.close();}
}
