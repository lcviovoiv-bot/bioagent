import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isVerifiedInvoicePaymentLink,
  paymentOrderIdFromRechargeOrderId,
  rechargeOrderIdForPaymentOrder,
} from "../src/lib/billing/payment-recharge-link";

describe("payment order to invoiceable recharge mapping", () => {
  const recharge = {
    id: "payment_order:pay_123",
    userId: "user-a",
    amountFen: 2500,
    status: "completed",
  };
  const payment = {
    id: "pay_123",
    userId: "user-a",
    amountFen: 2500,
    status: "paid",
    paymentMode: "live",
    providerOrderId: "provider_txn_123",
    providerTxnKey: JSON.stringify(["wechat", "merchant_test", "provider_txn_123"]),
    paidAt: new Date("2026-01-01T00:00:00.000Z"),
  };

  it("uses a reserved server-side recharge id and resolves an exact valid payment", () => {
    assert.equal(rechargeOrderIdForPaymentOrder("pay_123"), recharge.id);
    assert.equal(paymentOrderIdFromRechargeOrderId(recharge.id), payment.id);
    assert.equal(isVerifiedInvoicePaymentLink(recharge, payment), true);
  });

  it("never links on a cross-user, amount, payment status, or non-live mismatch", () => {
    assert.equal(isVerifiedInvoicePaymentLink(recharge, { ...payment, userId: "user-b" }), false);
    assert.equal(isVerifiedInvoicePaymentLink(recharge, { ...payment, amountFen: 2499 }), false);
    assert.equal(isVerifiedInvoicePaymentLink(recharge, { ...payment, status: "pending" }), false);
    assert.equal(isVerifiedInvoicePaymentLink(recharge, { ...payment, paymentMode: "sandbox" }), false);
    assert.equal(isVerifiedInvoicePaymentLink({ ...recharge, status: "test" }, payment), false);
    assert.equal(isVerifiedInvoicePaymentLink(recharge, { ...payment, providerTxnKey: null }), false);
  });

  it("keeps historical recharge ids unmapped instead of guessing", () => {
    assert.equal(paymentOrderIdFromRechargeOrderId("legacy_recharge_1"), null);
  });
});
