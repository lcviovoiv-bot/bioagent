import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { CHANNEL_LABEL, CHANNEL_PLAN, PAYMENT_CHANNELS } from "@/lib/payments/catalog";
import { createPaymentOrder, listPaymentOrders, PaymentError, resolvePaymentRoute } from "@/lib/payments/orders";
import { detectScene } from "@/lib/payments/checkout";

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    const [orders, channels] = await Promise.all([
      listPaymentOrders(userId),
      Promise.all(PAYMENT_CHANNELS.map(async (id) => {
        try {
          const { paymentMode } = await resolvePaymentRoute(id);
          return { id, label: CHANNEL_LABEL[id], plan: CHANNEL_PLAN[id], available: true, mode: paymentMode };
        } catch {
          return { id, label: CHANNEL_LABEL[id], plan: CHANNEL_PLAN[id], available: false, mode: null };
        }
      })),
    ]);
    return NextResponse.json({ ownerId: userId, orders, channels }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "订单暂时无法读取" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const body = (await req.json()) as { channel?: string; instrument?: string; amountFen?: number };
  // 由 UA 判断是 PC（出二维码）还是手机（跳转支付 App）；H5 风控需要终端 IP。
  const scene = detectScene(req.headers.get("user-agent") || "");
  const clientIp =
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    req.headers.get("x-real-ip") ||
    undefined;
  try {
    const result = await createPaymentOrder({
      userId,
      channel: body.channel || "",
      instrument: body.instrument,
      amountFen: body.amountFen || 0,
      scene,
      clientIp,
    });
    return NextResponse.json({ ...result, ownerId: userId }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
