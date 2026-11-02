// Explicitly staged callback adapter. The caller supplies the real signature
// verifier and a durable restricted evidence store; it never returns provider ACK.
import { acceptVerifiedNotice } from './recovery-inbox.mjs';
export async function quarantinePaymentCallback({db,request,verify,retainEvidence,clock,deadlineMs,operationId}) {
  if (typeof verify!=='function' || typeof retainEvidence!=='function' || typeof clock!=='function' || !Number.isSafeInteger(deadlineMs) || deadlineMs<=0) throw Error('callback_configuration_invalid');
  const verified=await verify(request);
  if (!verified || verified.mode!=='live' || verified.currency!=='CNY' || !['wechat','wecom','alipay'].includes(verified.channel) || !/^sha256:[a-f0-9]{64}$/.test(verified.verifiedKeyVersion) || !verified.merchantId || !verified.merchantAppId || !verified.orderId || !verified.providerOrderId || !Number.isSafeInteger(verified.amountFen) || verified.amountFen<=0) throw Error('verified_callback_invalid');
  // The returned reference must point to encrypted/restricted durable evidence.
  // If this fails no inbox record or successful response is produced.
  const evidence=await retainEvidence(request,verified);
  if (!evidence || typeof evidence.reference!=='string') throw Error('evidence_not_retained');
  const now=clock();
  const result=acceptVerifiedNotice(db,{provider:verified.channel,mode:verified.mode,merchantId:verified.merchantId,transactionId:verified.providerOrderId,orderId:verified.orderId,merchantAppId:verified.merchantAppId,amountFen:verified.amountFen,currency:verified.currency,keyVersion:verified.verifiedKeyVersion,evidenceRef:evidence.reference},now,now+deadlineMs,operationId,'verified-callback');
  return {...result,providerAcknowledged:false};
}
