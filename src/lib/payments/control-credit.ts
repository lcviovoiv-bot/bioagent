import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  ControlCallError,
  creditSessionWallet,
  creditWalletByPhone,
  readSessionWallet,
  type ControlCreditResult,
} from "@/lib/control/billing";
import { callControl, passthrough, transportFailure } from "@/lib/control/proxy";
import { CHANNEL_LABEL, instrumentLabel, type PaymentChannel } from "@/lib/payments/catalog";
import { PaymentError, sandboxPaymentsEnabled } from "@/lib/payments/orders";
import { rechargeOrderIdForPaymentOrder } from "@/lib/billing/payment-recharge-link";
import { assertVerifiedNotifyMatchesOrder, claimVerifiedNotify, providerTransactionKey, type VerifiedNotify } from "@/lib/payments/notify";

export function paymentCreditKey(orderId: string): string {
  return `payment:${orderId}`;
}

/** Go keys credits by (userID, key), but these APIs resolve a mutable phone/session.
 * No runtime switch may enable this until an immutable recipient protocol is reviewed.
 * Do not mutate, release or refund historical orders while recipient binding is unknown.
 */
function requireStableControlPaymentRecipient(): void {
  throw new PaymentError("control_payment_recipient_binding_unavailable", 503);
}

function logControlCredit(fields: Record<string, string | number | boolean>) {
  console.info(JSON.stringify({ event: "payment_control_credit", ...fields }));
}

function phoneFromMe(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const user = (body as { user?: unknown }).user;
  if (!user || typeof user !== "object") return "";
  const phone = (user as { phone?: unknown }).phone;
  return typeof phone === "string" ? phone : "";
}

async function markControlFailed(orderId: string) {
  await prisma.paymentOrder.updateMany({
    where: { id: orderId, status: "pending" },
    data: { controlCreditStatus: "failed", controlCreditKey: paymentCreditKey(orderId) },
  });
}

async function markOrderPaid(
  order: { id: string; userId: string; amountFen: number },
  note: string,
  providerOrderId: string,
  credit: ControlCreditResult,
  verified: VerifiedNotify,
) {
  if (credit.ledgerAmountFen != null && credit.ledgerAmountFen !== order.amountFen) {
    await markControlFailed(order.id);
    logControlCredit({
      orderId: order.id,
      amountFen: order.amountFen,
      ledgerAmountFen: credit.ledgerAmountFen,
      result: "amount_mismatch",
      alreadyCredited: credit.alreadyCredited === true,
    });
    throw new PaymentError("入账金额与订单不一致", 409);
  }
  const now = new Date();
  const key = paymentCreditKey(order.id);
  await prisma.$transaction(async (tx) => {
    const current = await tx.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
    assertVerifiedNotifyMatchesOrder(current, verified, "control");
    const claimed = await tx.paymentOrder.updateMany({
      where: { id: order.id, status: "pending", providerOrderId: verified.providerOrderId,
        providerTxnKey: providerTransactionKey(verified), amountFen: order.amountFen,
        currency: "CNY", quoteVersion: "CNY_TOPUP_V1", paymentMode: verified.mode, walletAuthority: "control",
        merchantAppId: current.merchantAppId, merchantId: current.merchantId },
      data: {
        status: "paid",
        paidAt: now,
        providerOrderId,
        note,
        controlCreditStatus: "credited",
        controlLedgerId: credit.ledgerId,
        controlCreditKey: key,
      },
    });
    if (claimed.count === 1) {
      await tx.rechargeOrder.create({
        data: {
          id: rechargeOrderIdForPaymentOrder(order.id),
          userId: order.userId,
          amountFen: order.amountFen,
          status: verified.mode === "live" ? "completed" : "test",
          note,
          paidAt: now,
        },
      });
      return;
    }
    const replay = await tx.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
    assertVerifiedNotifyMatchesOrder(replay, verified, "control");
    if (replay.status !== "paid") throw new PaymentError("订单确认并发冲突", 409);
    const confirmed = await tx.paymentOrder.updateMany({
      where: { id: order.id, status: "paid", providerOrderId: verified.providerOrderId,
        providerTxnKey: providerTransactionKey(verified), amountFen: order.amountFen,
        currency: "CNY", quoteVersion: "CNY_TOPUP_V1", paymentMode: verified.mode, walletAuthority: "control",
        merchantAppId: replay.merchantAppId, merchantId: replay.merchantId },
      data: {
        controlCreditStatus: "credited",
        controlLedgerId: credit.ledgerId,
        controlCreditKey: key,
      },
    });
    if (confirmed.count !== 1) throw new PaymentError("订单确认并发冲突", 409);
  });
  logControlCredit({
    orderId: order.id,
    amountFen: order.amountFen,
    ledgerId: credit.ledgerId,
    result: "credited",
    alreadyCredited: credit.alreadyCredited === true,
  });
  return prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
}

function controlErrorResponse(e: unknown): NextResponse | null {
  if (e instanceof ControlCallError) {
    return NextResponse.json({ error: e.message }, { status: e.status });
  }
  return null;
}

/**
 * Sandbox confirm. Payment order stays in Prisma. Available balance is credited
 * on the Go wallet of the zs_session user, and only when that user's phone owns
 * the order. Prisma userWallet / walletLedger are not written.
 */
export async function completeSandboxViaControl(req: Request, orderId: string): Promise<NextResponse> {
  if (!sandboxPaymentsEnabled()) {
    return NextResponse.json({ error: "未开启沙箱支付" }, { status: 403 });
  }
  try {
    requireStableControlPaymentRecipient();
  } catch (error) {
    if (error instanceof PaymentError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
  const me = await callControl(req, "/v1/me", { method: "GET" });
  const transport = transportFailure(me);
  if (transport) return transport;
  if (me.kind !== "http") return NextResponse.json({ error: "control_unreachable" }, { status: 502 });
  if (me.status !== 200) return passthrough(me);
  const phone = phoneFromMe(me.json);
  if (!phone) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  let order = await prisma.paymentOrder.findUnique({
    where: { id: orderId },
    include: { user: { select: { phone: true } } },
  });
  if (!order || order.user.phone !== phone) {
    return NextResponse.json({ error: "订单不存在" }, { status: 404 });
  }
  const verified: VerifiedNotify = { orderId: order.id, channel: order.channel as PaymentChannel,
    amountFen: order.amountFen, mode: "sandbox", providerOrderId: `sandbox_${order.id}` };
  try {
    const claimed = await prisma.$transaction((tx) => claimVerifiedNotify(tx, verified, "control"));
    order = { ...order, ...claimed };
  } catch (error) {
    if (error instanceof PaymentError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
  if (order.status === "paid") {
    try {
      const wallet = await readSessionWallet(req);
      return NextResponse.json({ order, wallet, alreadyPaid: true });
    } catch (e) {
      const res = controlErrorResponse(e);
      if (res) return res;
      throw e;
    }
  }
  if (order.status !== "pending") {
    return NextResponse.json({ error: "订单已关闭，无法支付" }, { status: 400 });
  }

  const channel = order.channel as PaymentChannel;
  const label = instrumentLabel(channel, order.instrument);
  const note = `${CHANNEL_LABEL[channel]}到账 · ${label}`;
  try {
    const wallet = await creditSessionWallet(req, {
      amountFen: order.amountFen,
      note,
      idempotencyKey: paymentCreditKey(order.id),
    });
    const paid = await markOrderPaid(order, note, `sandbox_${order.id}`, wallet, verified);
    return NextResponse.json({ order: paid, wallet, alreadyPaid: false });
  } catch (e) {
    if (!(e instanceof PaymentError)) {
      await markControlFailed(order.id);
      logControlCredit({ orderId: order.id, amountFen: order.amountFen, result: "failed" });
    }
    const res = controlErrorResponse(e);
    if (res) return res;
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}

/**
 * Verified provider notify. Signature checks stay in Next. The wallet credit
 * is Go's, keyed by the order owner's phone and `payment:<orderId>`.
 */
export async function creditNotifyViaControl(verified: VerifiedNotify) {
  requireStableControlPaymentRecipient();
  const order = await prisma.$transaction(async (tx) => {
    const claimed = await claimVerifiedNotify(tx, verified, "control");
    const user = await tx.user.findUniqueOrThrow({ where: { id: claimed.userId }, select: { phone: true } });
    return { ...claimed, user };
  });
  if (!order) throw new PaymentError("订单不存在", 404);
  const expectedChannel = order.channel === "wecom" ? "wechat" : order.channel;
  const incoming = verified.channel === "wecom" ? "wechat" : verified.channel;
  if (expectedChannel !== incoming && order.channel !== verified.channel) {
    throw new PaymentError("通道不匹配", 400);
  }
  if (order.amountFen !== verified.amountFen) {
    throw new PaymentError("金额不匹配", 400);
  }
  if (order.status === "paid") {
    return { order, alreadyPaid: true as const };
  }
  if (order.status !== "pending") {
    throw new PaymentError("订单已关闭，无法入账", 409);
  }
  const channel = order.channel as PaymentChannel;
  const label = instrumentLabel(channel, order.instrument);
  const note =
    verified.mode === "sandbox"
      ? `沙箱 notify 入账 · ${label}`
      : `${CHANNEL_LABEL[channel]} notify 验签入账 · ${label}`;
  let credit;
  try {
    credit = await creditWalletByPhone({
      phone: order.user.phone,
      amountFen: order.amountFen,
      note,
      idempotencyKey: paymentCreditKey(order.id),
    });
  } catch (e) {
    await markControlFailed(order.id);
    logControlCredit({ orderId: order.id, amountFen: order.amountFen, result: "failed" });
    throw e;
  }
  const paid = await markOrderPaid(order, note, verified.providerOrderId, credit, verified);
  return { order: paid, alreadyPaid: false as const };
}
