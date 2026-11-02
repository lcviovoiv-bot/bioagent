import type { ControlPaymentCreditV2Input, ControlPaymentReceiptV2 } from "@/lib/control/billing";

export type ControlSubjectOrder = {
  id: string; protocolVersion: number; ledgerInstanceId: string; recipientUserId: string; recipientSubject: string;
  channel: string; instrument: string; amountFen: number; currency: string; quoteVersion: string; paymentMode: string;
  merchantAppId: string; merchantId: string; providerOrderId: string; providerTxnKey: string | null;
  status: string; controlCreditKey: string; controlLedgerId: string; controlWriterEpoch: string | null;
  controlReceiptCreatedAt: string | null; createdAt: string; updatedAt: string;
};

/** Only the existing signature verifier may construct this input. This adapter does not verify signatures. */
export type VerifiedControlSubjectNotice = {
  orderId: string; channel: "wechat" | "wecom" | "alipay"; amountFen: number; currency: "CNY";
  mode: "live"; merchantAppId: string; merchantId: string; providerOrderId: string;
};

export type ControlSubjectClaim = {
  ownerKind: "control-order"; ownerOrderId: string; paymentKey: string; providerTxnKey: string;
};

/** Implementation must use ONE database transaction, including global claim and order mutation.
 * Database UNIQUE constraints must cover providerTxnKey, paymentKey and (ownerKind,ownerOrderId).
 * claimTransaction must compare existing claims exactly, or INSERT+CAS together; no read-only claim.
 * compareAndSetPaid must compare the complete expected row and write status/receipt atomically.
 */
export interface ControlSubjectTransaction {
  assertReady(): Promise<void>;
  findOrder(id: string): Promise<ControlSubjectOrder | null>;
  claimTransaction(expected: ControlSubjectOrder, claim: ControlSubjectClaim, providerOrderId: string): Promise<void>;
  assertClaim(claim: ControlSubjectClaim): Promise<void>;
  compareAndSetPaid(expected: ControlSubjectOrder, receipt: ControlPaymentReceiptV2): Promise<boolean>;
}

export interface ControlSubjectDependencies {
  transaction<T>(fn: (tx: ControlSubjectTransaction) => Promise<T>): Promise<T>;
  credit(input: ControlPaymentCreditV2Input): Promise<{ receipt: ControlPaymentReceiptV2; replayed: boolean }>;
  lookup(input: ControlPaymentCreditV2Input): Promise<{ found: true; receipt: ControlPaymentReceiptV2 } | { found: false; receipt: null }>;
}

export class ControlSubjectPaymentError extends Error {
  constructor(public code: string, public status: 409 | 503 = 409) { super(code); this.name = "ControlSubjectPaymentError"; }
}

function fail(code: string, status: 409 | 503 = 409): never { throw new ControlSubjectPaymentError(code, status); }
function identifier(v: unknown): v is string { return typeof v === "string" && v === v.trim() && /^[A-Za-z0-9._-]{1,200}$/.test(v); }
function provider(channel: string) { return channel === "wecom" ? "wechat" : channel; }
function validate(order: ControlSubjectOrder, notice: VerifiedControlSubjectNotice) {
  if (!identifier(order.id) || !/^cpo_[A-Za-z0-9._-]{1,180}$/.test(order.id) || order.id !== notice.orderId || order.protocolVersion !== 2 ||
      !identifier(order.ledgerInstanceId) || !identifier(order.recipientUserId) || order.recipientSubject !== `control:${order.ledgerInstanceId}:${order.recipientUserId}`) fail("control_subject_binding_invalid");
  if (order.paymentMode !== "live" || notice.mode !== "live" || order.currency !== "CNY" || notice.currency !== "CNY" || order.quoteVersion !== "CNY_TOPUP_V1") fail("control_subject_quote_invalid");
  if (!["wechat", "alipay"].includes(provider(order.channel)) || provider(order.channel) !== provider(notice.channel) ||
      !identifier(order.merchantId) || !identifier(order.merchantAppId) || !identifier(notice.providerOrderId) ||
      order.merchantId !== notice.merchantId || order.merchantAppId !== notice.merchantAppId ||
      !Number.isSafeInteger(order.amountFen) || order.amountFen < 100 || order.amountFen > 5_000_000 || order.amountFen !== notice.amountFen) fail("control_subject_notice_mismatch");
  if (order.status !== "pending" && order.status !== "paid") fail("control_subject_order_closed");
  const key = JSON.stringify([provider(order.channel), order.merchantId, notice.providerOrderId]);
  if ((order.providerTxnKey !== null && order.providerTxnKey !== key) || (order.providerOrderId !== "" && order.providerOrderId !== notice.providerOrderId) ||
      (order.controlCreditKey !== "" && order.controlCreditKey !== `payment:${order.id}`)) fail("control_subject_claim_mismatch");
  if (order.status === "paid" && (order.providerTxnKey !== key || order.providerOrderId !== notice.providerOrderId || order.controlCreditKey !== `payment:${order.id}` ||
      !identifier(order.controlLedgerId) || !identifier(order.controlWriterEpoch) || typeof order.controlReceiptCreatedAt !== "string")) fail("control_subject_receipt_missing");
  if (order.status === "pending" && (order.controlLedgerId !== "" || order.controlWriterEpoch !== null || order.controlReceiptCreatedAt !== null)) fail("control_subject_partial_receipt");
}

function inputFor(order: ControlSubjectOrder, notice: VerifiedControlSubjectNotice): ControlPaymentCreditV2Input {
  return { protocolVersion: 2, ledgerInstanceId: order.ledgerInstanceId, recipientUserId: order.recipientUserId, recipientSubject: order.recipientSubject,
    paymentKey: `payment:${order.id}`, amountFen: order.amountFen, currency: "CNY", mode: "live", provider: provider(order.channel) as "wechat" | "alipay",
    merchantId: order.merchantId, providerTransactionId: notice.providerOrderId };
}

function receiptFor(raw: ControlPaymentReceiptV2, expected: ControlPaymentCreditV2Input): ControlPaymentReceiptV2 {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("control_subject_receipt_invalid", 503);
  const keys = [...Object.keys(expected), "ledgerId", "writerEpoch", "createdAt"];
  if (Object.keys(raw).length !== keys.length || keys.some(k => !Object.prototype.hasOwnProperty.call(raw, k))) fail("control_subject_receipt_invalid", 503);
  for (const key of Object.keys(expected) as (keyof ControlPaymentCreditV2Input)[]) if (raw[key] !== expected[key]) fail("control_subject_receipt_conflict");
  if (!identifier(raw.ledgerId) || !identifier(raw.writerEpoch) || typeof raw.createdAt !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(raw.createdAt) || !Number.isFinite(Date.parse(raw.createdAt))) fail("control_subject_receipt_invalid", 503);
  const [year, month, day, hour, minute, second] = raw.createdAt.slice(0, 19).split(/[-T:]/).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (raw.createdAt !== raw.createdAt.trim() || year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1] || hour > 23 || minute > 59 || second > 59) fail("control_subject_receipt_invalid", 503);
  return { ...raw };
}

const frozenFields = ["id", "protocolVersion", "ledgerInstanceId", "recipientUserId", "recipientSubject", "channel", "instrument", "amountFen", "currency", "quoteVersion", "paymentMode", "merchantAppId", "merchantId", "createdAt"] as const;

/**
 * Trusted internal recovery primitive, not an HTTP endpoint. It reconstructs
 * a notice only from an already committed claim. A future authenticated
 * worker must also enforce the live cutover gate before calling it.
 */
export async function recoverClaimedControlSubject(orderId: string, deps: ControlSubjectDependencies) {
  const notice = await deps.transaction(async tx => {
    await tx.assertReady();
    const order = await tx.findOrder(orderId);
    if (!order || order.status !== "pending" || !order.providerTxnKey || !order.providerOrderId || !order.controlCreditKey) fail("control_subject_claim_missing");
    if (!["wechat", "wecom", "alipay"].includes(order.channel)) fail("control_subject_notice_mismatch");
    const recovered: VerifiedControlSubjectNotice = {
      orderId: order.id, channel: order.channel as VerifiedControlSubjectNotice["channel"], amountFen: order.amountFen,
      currency: "CNY", mode: "live", merchantAppId: order.merchantAppId, merchantId: order.merchantId,
      providerOrderId: order.providerOrderId,
    };
    validate(order, recovered);
    await tx.assertClaim({ ownerKind: "control-order", ownerOrderId: order.id, paymentKey: order.controlCreditKey, providerTxnKey: order.providerTxnKey });
    return recovered;
  });
  return handleControlSubjectCallback(notice, deps);
}

/** No User/phone, local wallet, flags, invoice or recharge APIs are available to this adapter. */
export async function handleControlSubjectCallback(rawNotice: VerifiedControlSubjectNotice, deps: ControlSubjectDependencies) {
  const notice = { ...rawNotice };
  if (notice.mode !== "live") fail("control_subject_sandbox_unavailable", 503);
  const initial = await deps.transaction(async tx => {
    await tx.assertReady();
    const found = await tx.findOrder(notice.orderId);
    if (!found) fail("control_subject_order_not_found");
    const order = { ...found };
    validate(order, notice);
    const claim: ControlSubjectClaim = { ownerKind: "control-order", ownerOrderId: order.id, paymentKey: `payment:${order.id}`,
      providerTxnKey: JSON.stringify([provider(order.channel), order.merchantId, notice.providerOrderId]) };
    if (order.status === "pending") await tx.claimTransaction(order, claim, notice.providerOrderId);
    await tx.assertClaim(claim);
    const bound = await tx.findOrder(order.id);
    if (!bound || bound.providerTxnKey !== claim.providerTxnKey || bound.providerOrderId !== notice.providerOrderId || bound.controlCreditKey !== claim.paymentKey ||
        frozenFields.some(key => bound[key] !== order[key])) fail("control_subject_claim_not_persisted");
    validate(bound, notice);
    return { order: { ...bound }, claim, input: inputFor(order, notice) };
  });
  let rawReceipt: ControlPaymentReceiptV2;
  if (initial.order.status === "paid") {
    const result = await deps.lookup({ ...initial.input });
    if (!result || typeof result !== "object" || typeof result.found !== "boolean" || Object.keys(result).length !== 2 || !Object.prototype.hasOwnProperty.call(result, "receipt")) fail("control_subject_lookup_invalid", 503);
    if (result.found === false && result.receipt !== null) fail("control_subject_lookup_invalid", 503);
    if (result.found !== true) fail("control_subject_receipt_not_found");
    rawReceipt = result.receipt;
  } else {
    const result = await deps.credit({ ...initial.input });
    if (!result || typeof result !== "object" || Object.keys(result).length !== 2 || !Object.prototype.hasOwnProperty.call(result, "receipt") || typeof result.replayed !== "boolean") fail("control_subject_credit_response_invalid", 503);
    rawReceipt = result.receipt;
  }
  const receipt = receiptFor(rawReceipt, initial.input);
  return deps.transaction(async tx => {
    await tx.assertReady();
    const current = await tx.findOrder(initial.order.id);
    if (!current) fail("control_subject_order_not_found");
    validate(current, notice);
    if (frozenFields.some(key => current[key] !== initial.order[key]) || current.providerTxnKey !== initial.claim.providerTxnKey ||
        current.providerOrderId !== notice.providerOrderId || current.controlCreditKey !== initial.claim.paymentKey) fail("control_subject_snapshot_changed");
    await tx.assertClaim(initial.claim);
    if (current.status === "paid") {
      if (current.controlLedgerId !== receipt.ledgerId || current.controlWriterEpoch !== receipt.writerEpoch || current.controlReceiptCreatedAt !== receipt.createdAt) fail("control_subject_receipt_conflict");
      return { order: { ...current }, alreadyPaid: true as const };
    }
    if (!(await tx.compareAndSetPaid({ ...current }, receipt))) fail("control_subject_confirm_conflict");
    const paid = await tx.findOrder(current.id);
    if (!paid || paid.status !== "paid" || paid.controlLedgerId !== receipt.ledgerId || paid.controlWriterEpoch !== receipt.writerEpoch || paid.controlReceiptCreatedAt !== receipt.createdAt ||
        frozenFields.some(key => paid[key] !== current[key]) || paid.providerTxnKey !== initial.claim.providerTxnKey || paid.providerOrderId !== notice.providerOrderId || paid.controlCreditKey !== initial.claim.paymentKey) fail("control_subject_confirm_not_persisted");
    return { order: { ...paid }, alreadyPaid: false as const };
  });
}
