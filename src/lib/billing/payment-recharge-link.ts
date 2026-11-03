const PAYMENT_RECHARGE_PREFIX = "payment_order:";

export function rechargeOrderIdForPaymentOrder(paymentOrderId: string): string {
  const id = paymentOrderId.trim();
  if (!id) throw new Error("payment order id is required");
  return `${PAYMENT_RECHARGE_PREFIX}${id}`;
}

export function paymentOrderIdFromRechargeOrderId(rechargeOrderId: string): string | null {
  if (!rechargeOrderId.startsWith(PAYMENT_RECHARGE_PREFIX)) return null;
  const id = rechargeOrderId.slice(PAYMENT_RECHARGE_PREFIX.length);
  return id || null;
}

export function isVerifiedInvoicePaymentLink(
  recharge: { id: string; userId: string; amountFen: number; status: string },
  payment: { id: string; userId: string; amountFen: number; status: string; paymentMode: string | null; providerOrderId?: string; providerTxnKey?: string | null; paidAt?: Date | string | null },
): boolean {
  return (
    recharge.status === "completed" &&
    payment.id === paymentOrderIdFromRechargeOrderId(recharge.id) &&
    payment.userId === recharge.userId &&
    payment.amountFen === recharge.amountFen &&
    payment.status === "paid" &&
    payment.paymentMode === "live" &&
    Boolean(payment.providerOrderId?.trim()) &&
    Boolean(payment.providerTxnKey?.trim()) &&
    Boolean(payment.paidAt)
  );
}
