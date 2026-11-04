import { prisma } from "@/lib/db";
import { walletAuthority } from "@/lib/control/wallet-authority";
import { resolveControlPaymentRecipientV2, type ControlPaymentBindingV2 } from "@/lib/control/billing";
import { newId } from "@/lib/ids";
import { isPaymentChannel, normalizeInstrument, type PaymentChannel } from "@/lib/payments/catalog";
import { createCheckoutIntent, type Scene } from "@/lib/payments/checkout";
import { assertControlOrderReady } from "@/lib/payments/control-order-readiness";
import { PaymentError, resolvePaymentRoute } from "@/lib/payments/orders";

type ControlOrderRow = { id: string; channel: string; amountFen: number | bigint; currency: string; paymentMode: string; status: string; createdAt: string };
const publicOrder = (row: ControlOrderRow) => ({ ...row, amountFen: Number(row.amountFen) });

/** No phone/local session linking: the Go service and Go session own this subject. */
export async function resolveControlOrderOwner(req: Request): Promise<ControlPaymentBindingV2> {
  if (walletAuthority() !== "control") throw new PaymentError("control_payment_unavailable", 503);
  return resolveControlPaymentRecipientV2(req);
}

export async function listControlSubjectOrders(binding: ControlPaymentBindingV2) {
  try { await assertControlOrderReady(prisma); } catch { throw new PaymentError("payment_schema_not_ready", 503); }
  const rows = await prisma.$queryRawUnsafe<ControlOrderRow[]>(
    `SELECT id,channel,amountFen,currency,paymentMode,status,createdAt FROM ControlPaymentOrder
     WHERE protocolVersion=? AND ledgerInstanceId=? AND recipientUserId=? AND recipientSubject=? ORDER BY createdAt DESC LIMIT 20`,
    binding.protocolVersion, binding.ledgerInstanceId, binding.recipientUserId, binding.recipientSubject,
  );
  return rows.map(publicOrder);
}

/** The route must obtain binding from resolveControlOrderOwner(req), never from request JSON. */
export async function createControlSubjectOrder(input: {
  binding: ControlPaymentBindingV2; channel: string; instrument?: string; amountFen: number; scene?: Scene; clientIp?: string;
}) {
  if (!isPaymentChannel(input.channel)) throw new PaymentError("不支持的支付通道");
  if (!Number.isSafeInteger(input.amountFen) || input.amountFen < 100 || input.amountFen > 5_000_000) throw new PaymentError("充值金额无效");
  const channel: PaymentChannel = input.channel;
  const instrument = normalizeInstrument(channel, input.instrument);
  const route = await resolvePaymentRoute(channel, true);
  if (route.walletAuthority !== "control" || route.paymentMode !== "live" || !route.merchantAppId || !route.merchantId) throw new PaymentError("control_payment_unavailable", 503);
  const id = newId("cpo");
  const now = new Date().toISOString();
  await prisma.$transaction(async (tx) => {
    await assertControlOrderReady(tx);
    await tx.$executeRawUnsafe(
      `INSERT INTO ControlPaymentOrder(id,protocolVersion,ledgerInstanceId,recipientUserId,recipientSubject,channel,instrument,amountFen,currency,quoteVersion,paymentMode,merchantAppId,merchantId,createdAt,updatedAt)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, input.binding.protocolVersion, input.binding.ledgerInstanceId, input.binding.recipientUserId, input.binding.recipientSubject,
      channel, instrument, input.amountFen, "CNY", "CNY_TOPUP_V1", "live", route.merchantAppId, route.merchantId, now, now,
    );
  }, { maxWait: 5_000, timeout: 10_000 });
  const order = { id, channel, amountFen: input.amountFen, currency: "CNY", paymentMode: "live", status: "pending", createdAt: now };
  try {
    const checkout = await createCheckoutIntent({ channel, instrument, orderId: id, amountFen: input.amountFen, paymentMode: "live",
      merchantAppId: route.merchantAppId, merchantId: route.merchantId, scene: input.scene, clientIp: input.clientIp });
    return { order, checkout };
  } catch {
    // The durable pending row remains for reconciliation; never create a second
    // provider request or silently fall back to a different payment mode.
    throw new PaymentError("创建收银信息失败，请先核对订单", 502);
  }
}
