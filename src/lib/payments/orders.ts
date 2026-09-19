import { prisma } from "@/lib/db";
import { newId } from "@/lib/ids";
import { rechargeInTx } from "@/lib/billing/wallet";
import { buildCheckout, type CheckoutIntent } from "@/lib/payments/checkout";
import {
  CHANNEL_LABEL,
  instrumentLabel,
  isPaymentChannel,
  normalizeInstrument,
  type PaymentChannel,
} from "@/lib/payments/catalog";

export class PaymentError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
    this.name = "PaymentError";
  }
}

export function sandboxPaymentsEnabled() {
  // Production must explicitly opt into sandbox money; fail-closed by default
  // so a real deployment never credits wallets from a fake payment channel.
  if (process.env.NODE_ENV === "production") {
    return process.env.PAYMENT_SANDBOX === "1";
  }
  return process.env.PAYMENT_SANDBOX !== "0";
}

export async function createPaymentOrder(input: {
  userId: string;
  channel: string;
  instrument?: string;
  amountFen: number;
}): Promise<{ order: Awaited<ReturnType<typeof prisma.paymentOrder.create>>; checkout: CheckoutIntent }> {
  if (!isPaymentChannel(input.channel)) {
    throw new PaymentError("不支持的支付通道");
  }
  const amountFen = Math.round(input.amountFen);
  if (!Number.isInteger(amountFen) || amountFen < 100) {
    throw new PaymentError("充值金额至少 1.00 积分");
  }
  if (amountFen > 5_000_000) {
    throw new PaymentError("单笔充值不超过 50,000.00 积分");
  }
  const channel: PaymentChannel = input.channel;
  const instrument = normalizeInstrument(channel, input.instrument);
  const id = newId("pay");
  const checkout = buildCheckout(channel, instrument);
  const order = await prisma.paymentOrder.create({
    data: {
      id,
      userId: input.userId,
      channel,
      instrument,
      amountFen,
      status: "pending",
      note: `待支付 ${instrumentLabel(channel, instrument)}`,
    },
  });
  return { order, checkout };
}

export async function listPaymentOrders(userId: string, take = 20) {
  return prisma.paymentOrder.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take,
  });
}

export async function completeSandboxPayment(input: { userId: string; orderId: string }) {
  if (!sandboxPaymentsEnabled()) {
    throw new PaymentError("未开启沙箱支付", 403);
  }
  return prisma.$transaction(async (tx) => {
    const order = await tx.paymentOrder.findUnique({ where: { id: input.orderId } });
    if (!order || order.userId !== input.userId) {
      throw new PaymentError("订单不存在", 404);
    }
    if (order.status === "paid") {
      const wallet = await tx.userWallet.findUniqueOrThrow({ where: { userId: input.userId } });
      return { order, wallet, alreadyPaid: true };
    }
    if (order.status !== "pending") {
      throw new PaymentError("订单已关闭，无法支付");
    }
    const channel = order.channel as PaymentChannel;
    const label = instrumentLabel(channel, order.instrument);
    const wallet = await rechargeInTx(
      tx,
      input.userId,
      order.amountFen,
      `${CHANNEL_LABEL[channel]}到账 · ${label}`,
    );
    const paid = await tx.paymentOrder.update({
      where: { id: order.id },
      data: {
        status: "paid",
        paidAt: new Date(),
        providerOrderId: `sandbox_${order.id}`,
        note: `沙箱确认 ${label}`,
      },
    });
    return { order: paid, wallet, alreadyPaid: false };
  });
}
