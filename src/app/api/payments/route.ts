import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { CHANNEL_LABEL, CHANNEL_PLAN, PAYMENT_CHANNELS } from "@/lib/payments/catalog";
import { createPaymentOrder, listPaymentOrders, PaymentError } from "@/lib/payments/orders";
import { detectScene } from "@/lib/payments/checkout";

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const orders = await listPaymentOrders(userId);
  return NextResponse.json({
    orders,
    channels: PAYMENT_CHANNELS.map((id) => ({
      id,
      label: CHANNEL_LABEL[id],
      plan: CHANNEL_PLAN[id],
    })),
  });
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
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
