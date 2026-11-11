import { prisma } from "@/lib/db";
import { walletAuthorityLabel } from "@/lib/control/wallet-authority";
import { assertControlOrderReady } from "@/lib/payments/control-order-readiness";
import { livePaymentCutoverReady } from "@/lib/payments/live-cutover";
import { newId } from "@/lib/ids";
import { rechargeInTx } from "@/lib/billing/wallet";
import { activateProSubscription, isProCycle } from "@/lib/billing/pro-subscription";
import { createCheckoutIntent, type CheckoutIntent, type Scene } from "@/lib/payments/checkout";
import {
  CHANNEL_LABEL,
  instrumentLabel,
  isPaymentChannel,
  normalizeInstrument,
  liveChannelConfigured,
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

// Off by default. Enable only in an isolated joint v2 test or after the Go
// authority, migrations and end-to-end cutover have been independently approved.
function controlSubjectWritesReady(): boolean { return process.env.BIOAGENT_CONTROL_PAYMENT_V2 === "1"; }

/** Server-side channel readiness; used for both display and order admission. */
export async function resolvePaymentRoute(channel: PaymentChannel, authenticatedControl = false): Promise<{
  paymentMode: "sandbox" | "live"; merchantAppId: string | null; merchantId: string | null; walletAuthority: "local" | "control";
}> {
  // Snapshot the exact route before creating a payable order; never fall back
  // from a misconfigured live channel to a sandbox checkout.
  const paymentMode = process.env.LIVE_PAYMENTS === "1" ? "live" : "sandbox";
  if (paymentMode === "live" && !livePaymentCutoverReady()) throw new PaymentError("payment_live_cutover_not_ready", 503);
  if (paymentMode === "sandbox" && !sandboxPaymentsEnabled()) throw new PaymentError("支付通道未启用", 503);
  if (paymentMode === "live" && (!liveChannelConfigured(channel) || (channel === "wecom" && !liveChannelConfigured("wechat")) || channel === "unionpay" || (channel === "alipay" && process.env.ALIPAY_USE_SANDBOX_GATEWAY === "1"))) {
    throw new PaymentError("支付通道未完成配置", 503);
  }
  if (paymentMode === "live") {
    try {
      const raw = process.env.BIOGENIUS_PUBLIC_URL || "";
      const url = new URL(raw);
      if (raw !== raw.trim() || raw.includes("?") || raw.includes("#") || url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error("invalid_public_url");
    } catch { throw new PaymentError("支付回调地址未配置", 503); }
  }
  const wechat = channel === "wechat" || channel === "wecom";
  if (paymentMode === "live" && wechat && (
    (process.env.WECHAT_PAY_APIV3_KEY || "").length !== 32 ||
    Buffer.byteLength(process.env.WECHAT_PAY_APIV3_KEY || "", "utf8") !== 32 ||
    (!process.env.WECHAT_PAY_PLATFORM_CERT && !process.env.WECHAT_PAY_PUBLIC_KEY)
  )) throw new PaymentError("微信回调验证或解密配置不完整", 503);
  const merchantAppId = paymentMode === "live" ? (wechat ? process.env.WECHAT_PAY_APPID : process.env.ALIPAY_APP_ID) : null;
  const merchantId = paymentMode === "live" ? (wechat ? process.env.WECHAT_PAY_MCHID : (process.env.ALIPAY_SELLER_ID || process.env.ALIPAY_APP_ID)) : null;
  if (paymentMode === "live" && (!merchantAppId || !merchantId || merchantAppId !== merchantAppId.trim() || merchantId !== merchantId.trim())) throw new PaymentError("支付商户未完成配置", 503);
  const walletAuthority = walletAuthorityLabel();
  // Only the BFF branch that already resolved a v2 Go session may request a
  // control order. Go v2 intentionally supports live receipts only.
  if (walletAuthority === "control" && (!authenticatedControl || paymentMode !== "live" || !controlSubjectWritesReady())) throw new PaymentError("control_payment_recipient_binding_unavailable", 503);
  if (walletAuthority === "control") {
    try { await assertControlOrderReady(prisma); } catch { throw new PaymentError("payment_schema_not_ready", 503); }
  }
  return { paymentMode, merchantAppId: merchantAppId ?? null, merchantId: merchantId ?? null, walletAuthority };
}

export async function createPaymentOrder(input: {
  userId: string;
  channel: string;
  instrument?: string;
  amountFen: number;
  /** PC / 手机 / 微信内 —— 决定出二维码还是跳转 */
  scene?: Scene;
  /** H5 支付风控需要的用户终端 IP */
  clientIp?: string;
  /** JSAPI 支付所需 */
  openid?: string;
}): Promise<{ order: Awaited<ReturnType<typeof prisma.paymentOrder.create>>; checkout: CheckoutIntent }> {
  if (!isPaymentChannel(input.channel)) {
    throw new PaymentError("不支持的支付通道");
  }
  const amountFen = input.amountFen;
  if (!Number.isSafeInteger(amountFen) || amountFen < 100) {
    throw new PaymentError("充值金额至少 1.00 积分");
  }
  if (amountFen > 5_000_000) {
    throw new PaymentError("单笔充值不超过 50,000.00 积分");
  }
  const channel: PaymentChannel = input.channel;
  const instrument = normalizeInstrument(channel, input.instrument);
  const { paymentMode, merchantAppId, merchantId, walletAuthority } = await resolvePaymentRoute(channel);
  const id = newId("pay");
  // 先创建订单，再用订单号去通道侧下单：即便下单失败，订单仍留痕，便于排查与对账。
  const order = await prisma.paymentOrder.create({
    data: {
      id,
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
      note: `待支付 ${instrumentLabel(channel, instrument)}`,
    },
  });

  let checkout: CheckoutIntent;
  try {
    checkout = await createCheckoutIntent({
      channel,
      instrument,
      orderId: id,
      amountFen,
      paymentMode,
      merchantAppId: merchantAppId ?? null,
      merchantId: merchantId ?? null,
      scene: input.scene,
      clientIp: input.clientIp,
      openid: input.openid,
    });
  } catch (e) {
    // 通道侧下单失败时保留订单（pending），由用户重试或运维处理，不做静默降级。
    const message = e instanceof Error ? e.message : "下单失败";
    throw new PaymentError(message, /尚未完成下单对接/.test(message) ? 501 : 502);
  }
  return { order, checkout };
}

export async function listPaymentOrders(userId: string, take = 20) {
  // Pro checkouts share the audited PaymentOrder table but belong to the
  // subscription page, not the wallet top-up history.
  const pro = await prisma.proCheckout.findMany({ where: { userId }, select: { paymentOrderId: true } });
  return prisma.paymentOrder.findMany({
    where: { userId, ...(pro.length ? { id: { notIn: pro.map((row) => row.paymentOrderId) } } : {}) },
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
    if (order.currency !== "CNY" || order.quoteVersion !== "CNY_TOPUP_V1" || order.paymentMode !== "sandbox" || order.walletAuthority !== "local") {
      throw new PaymentError("订单支付快照不匹配", 409);
    }
    const pro = await tx.proCheckout.findUnique({ where: { paymentOrderId: order.id } });
    if (pro) {
      if (!isProCycle(pro.cycle)) throw new PaymentError("Pro 订单周期无效", 409);
      if (order.status === "pending") {
        const claimed = await tx.paymentOrder.updateMany({
          where: { id: order.id, status: "pending", paymentMode: "sandbox", walletAuthority: "local", currency: "CNY", quoteVersion: "CNY_TOPUP_V1" },
          data: { status: "paid", paidAt: new Date(), providerOrderId: `sandbox_${order.id}`, note: `沙箱确认 Pro ${pro.cycle === "annual" ? "按年" : "按月"}订阅` },
        });
        if (claimed.count !== 1) throw new PaymentError("订单状态已变化，请重试", 409);
      } else if (order.status !== "paid") {
        throw new PaymentError("订单已关闭，无法支付");
      }
      const subscription = await activateProSubscription(tx, {
        userId: order.userId,
        checkoutId: pro.id,
        paymentOrderId: order.id,
        cycle: pro.cycle,
        amountFen: pro.amountFen,
      });
      const paid = await tx.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
      return { order: paid, wallet: null, subscription, alreadyPaid: order.status === "paid" };
    }
    if (order.status === "paid") {
      try { await assertControlOrderReady(tx); } catch { throw new PaymentError("payment_schema_not_ready", 503); }
      const wallet = await tx.userWallet.findUniqueOrThrow({ where: { userId: input.userId } });
      return { order, wallet, alreadyPaid: true };
    }
    if (order.status !== "pending") {
      throw new PaymentError("订单已关闭，无法支付");
    }
    const channel = order.channel as PaymentChannel;
    const label = instrumentLabel(channel, order.instrument);
    try { await assertControlOrderReady(tx); } catch { throw new PaymentError("payment_schema_not_ready", 503); }
    // Claim before moving money; the conditional write and credit share a transaction.
    const claimed = await tx.paymentOrder.updateMany({
      where: { id: order.id, status: "pending", paymentMode: "sandbox", walletAuthority: "local", currency: "CNY", quoteVersion: "CNY_TOPUP_V1" },
      data: { status: "paid", paidAt: new Date(), providerOrderId: `sandbox_${order.id}`, note: `沙箱确认 ${label}` },
    });
    if (claimed.count !== 1) throw new PaymentError("订单状态已变化，请重试", 409);
    const wallet = await rechargeInTx(
      tx, input.userId, order.amountFen, `${CHANNEL_LABEL[channel]}到账 · ${label}`,
      { paymentOrderId: order.id, status: "test" },
    );
    const paid = await tx.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
    return { order: paid, wallet, alreadyPaid: false };
  });
}
