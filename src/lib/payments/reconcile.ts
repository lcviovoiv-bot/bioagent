import { lookupControlCredit } from "@/lib/control/billing";
import { controlProxyEnabled, controlServiceToken } from "@/lib/control/config";
import { prisma } from "@/lib/db";
import { paymentCreditKey } from "@/lib/payments/control-credit";

export type PaymentAlignment = "aligned" | "mismatch" | "failed" | "pending" | "local" | "unchecked";

export type GoCreditView = "credited" | "missing" | "amount_mismatch" | "unknown";

export function classifyPaymentCredit(input: {
  proxy: boolean;
  prismaStatus: string;
  controlCreditStatus: string;
  go: GoCreditView;
}): { alignment: PaymentAlignment; detail: string } {
  const { proxy, prismaStatus, controlCreditStatus, go } = input;
  if (!proxy) {
    if (prismaStatus === "paid") return { alignment: "local", detail: "flag off; Prisma wallet owns this payment" };
    return { alignment: "pending", detail: "flag off; order is not paid" };
  }
  if (go === "amount_mismatch") {
    return { alignment: "mismatch", detail: "Go ledger amount does not match the Prisma order" };
  }
  if (go === "credited" && prismaStatus === "paid" && controlCreditStatus === "credited") {
    return { alignment: "aligned", detail: "Prisma paid and Go ledger has payment:<orderId>" };
  }
  if (go === "credited" && prismaStatus !== "paid") {
    return { alignment: "mismatch", detail: "Go credited the order but Prisma is not paid" };
  }
  if (go === "credited" && controlCreditStatus !== "credited") {
    return { alignment: "mismatch", detail: "Go ledger has the key but the Prisma order is not marked credited" };
  }
  if (go === "missing" && controlCreditStatus === "credited") {
    return { alignment: "mismatch", detail: "Prisma says credited but Go has no ledger row" };
  }
  if (go === "missing" && controlCreditStatus === "failed") {
    return { alignment: "failed", detail: "last Go credit failed and the ledger row is absent" };
  }
  if (go === "missing" && prismaStatus === "paid" && controlCreditStatus === "none") {
    return { alignment: "local", detail: "paid on Prisma; Go has no credit for this order" };
  }
  if (go === "missing" && prismaStatus === "pending") {
    return { alignment: "pending", detail: "order is still pending and Go has no credit" };
  }
  if (go === "unknown" && controlCreditStatus === "failed") {
    return { alignment: "failed", detail: "last Go credit failed; live lookup was unavailable" };
  }
  if (go === "unknown") {
    return { alignment: "unchecked", detail: "Go ledger could not be read" };
  }
  return { alignment: "pending", detail: "order is not closed on Go" };
}

export async function listPaymentReconciliation(take: number) {
  const limit = Math.min(50, Math.max(1, Math.round(take) || 40));
  const proxy = controlProxyEnabled();
  const orders = await prisma.paymentOrder.findMany({
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { user: { select: { phone: true } } },
  });
  const canReadGo = proxy && controlServiceToken() !== "";
  const rows = [];
  for (const order of orders) {
    const key = order.controlCreditKey || paymentCreditKey(order.id);
    let go: GoCreditView = "unknown";
    let goLedgerId = "";
    let goAmountFen: number | null = null;
    if (canReadGo) {
      const looked = await lookupControlCredit(order.user.phone, key);
      if (looked == null) {
        go = "unknown";
      } else if (!looked.found) {
        go = "missing";
      } else if (looked.amountFen !== order.amountFen) {
        go = "amount_mismatch";
        goLedgerId = looked.ledgerId;
        goAmountFen = looked.amountFen;
      } else {
        go = "credited";
        goLedgerId = looked.ledgerId;
        goAmountFen = looked.amountFen;
      }
    }
    const judged = classifyPaymentCredit({
      proxy,
      prismaStatus: order.status,
      controlCreditStatus: order.controlCreditStatus,
      go: proxy ? go : "missing",
    });
    rows.push({
      orderId: order.id,
      phone: order.user.phone,
      channel: order.channel,
      amountFen: order.amountFen,
      prismaStatus: order.status,
      controlCreditStatus: order.controlCreditStatus,
      controlLedgerId: order.controlLedgerId,
      controlCreditKey: key,
      go,
      goLedgerId,
      goAmountFen,
      alignment: judged.alignment,
      detail: judged.detail,
      paidAt: order.paidAt,
    });
  }
  const summary = {
    aligned: 0,
    mismatch: 0,
    failed: 0,
    pending: 0,
    local: 0,
    unchecked: 0,
  };
  for (const row of rows) summary[row.alignment] += 1;
  return { proxy, summary, orders: rows };
}
