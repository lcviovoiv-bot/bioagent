import { prisma } from "@/lib/db";
import { newId } from "@/lib/ids";
import { createCheckoutIntent, type CheckoutIntent, type Scene } from "@/lib/payments/checkout";
import { isPaymentChannel, normalizeInstrument, type PaymentChannel } from "@/lib/payments/catalog";
import { PaymentError, resolvePaymentRoute } from "@/lib/payments/orders";
import {
  PRO_CYCLE_LABEL,
  PRO_PRICE_FEN,
  PRO_TERM_DAYS,
  isProCycle,
  type ProCycle,
} from "@/lib/billing/pro-subscription";

/**
 * Create a payable Pro term.
 *
 * The order keeps the existing `CNY_TOPUP_V1` quote snapshot so the already
 * audited notify/refund path can verify it unchanged. A `ProCheckout` row is
 * written in the same transaction; the payment callback uses that row to route
 * the receipt to a subscription instead of a wallet credit.
 */
export async function createProCheckout(input: {
  userId: string;
  cycle: ProCycle;
  channel: string;
  scene?: Scene;
  clientIp?: string;
}): Promise<{ order: Awaited<ReturnType<typeof prisma.paymentOrder.create>>; checkout: CheckoutIntent }> {
  if (!isProCycle(input.cycle)) throw new PaymentError("不支持的订阅周期");
  if (!isPaymentChannel(input.channel)) throw new PaymentError("不支持的支付通道");
  const channel: PaymentChannel = input.channel;
  const amountFen = PRO_PRICE_FEN[input.cycle];
  if (!Number.isSafeInteger(amountFen) || amountFen < 100) throw new PaymentError("订阅金额非法");
  const instrument = normalizeInstrument(channel, undefined);
  const { paymentMode, merchantAppId, merchantId, walletAuthority } = await resolvePaymentRoute(channel);
  if (walletAuthority !== "local") {
    throw new PaymentError("Pro 订阅当前仅支持本地账本部署", 503);
  }
  const orderId = newId("pay");
  const checkoutId = newId("pco");
  const label = `${PRO_CYCLE_LABEL[input.cycle]}订阅`;
  const order = await prisma.$transaction(async (tx) => {
    const created = await tx.paymentOrder.create({
      data: {
        id: orderId,
        userId: input.userId,
        channel,
        instrument,
        amountFen,
        currency: "CNY",
        quoteVersion: "CNY_TOPUP_V1",
        paymentMode,
        walletAuthority,
        merchantAppId,
        merchantId,
        status: "pending",
        note: `Pro ${label} · 待支付`,
      },
    });
    await tx.proCheckout.create({
      data: {
        id: checkoutId,
        userId: input.userId,
        paymentOrderId: created.id,
        cycle: input.cycle,
        amountFen,
        termDays: PRO_TERM_DAYS[input.cycle],
      },
    });
    return created;
  });

  try {
    const checkout = await createCheckoutIntent({
      channel,
      instrument,
      orderId,
      amountFen,
      paymentMode,
      merchantAppId: merchantAppId ?? null,
      merchantId: merchantId ?? null,
      scene: input.scene,
      clientIp: input.clientIp,
      subject: `BioAgent Pro ${label}`,
    });
    return { order, checkout };
  } catch (error) {
    const message = error instanceof Error ? error.message : "下单失败";
    throw new PaymentError(message, /尚未完成下单对接/.test(message) ? 501 : 502);
  }
}
