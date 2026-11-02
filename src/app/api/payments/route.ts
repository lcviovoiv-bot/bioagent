import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { controlProxyEnabled } from "@/lib/control/config";
import { ControlCallError } from "@/lib/control/billing";
import { resolveControlOrderOwner, listControlSubjectOrders, createControlSubjectOrder } from "@/lib/payments/control-subject-orders";
import { CHANNEL_LABEL, CHANNEL_PLAN, PAYMENT_CHANNELS } from "@/lib/payments/catalog";
import { createPaymentOrder, listPaymentOrders, PaymentError, resolvePaymentRoute } from "@/lib/payments/orders";
import { detectScene } from "@/lib/payments/checkout";

export async function GET(req: Request) {
  try {
    const control = controlProxyEnabled();
    const binding = control ? await resolveControlOrderOwner(req) : null;
    const localUser = control ? null : await requireLinkedUser(req);
    if (localUser instanceof NextResponse) return localUser;
    const ownerId = binding?.recipientSubject ?? localUser;
    if (!ownerId) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
    const [orders, channels] = await Promise.all([
      binding ? listControlSubjectOrders(binding) : listPaymentOrders(ownerId),
      Promise.all(PAYMENT_CHANNELS.map(async (id) => {
        try {
          const { paymentMode } = await resolvePaymentRoute(id, !!binding);
          return { id, label: CHANNEL_LABEL[id], plan: CHANNEL_PLAN[id], available: true, mode: paymentMode };
        } catch {
          return { id, label: CHANNEL_LABEL[id], plan: CHANNEL_PLAN[id], available: false, mode: null };
        }
      })),
    ]);
    return NextResponse.json({ ownerId, orders, channels }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const status = error instanceof ControlCallError && (error.status === 401 || error.status === 403) ? error.status : 503;
    return NextResponse.json({ error: status === 503 ? "订单暂时无法读取" : "会话未授权" }, { status, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(req: Request) {
  try {
    const control = controlProxyEnabled();
    const binding = control ? await resolveControlOrderOwner(req) : null;
    const localUser = control ? null : await requireLinkedUser(req);
    if (localUser instanceof NextResponse) return localUser;
    const ownerId = binding?.recipientSubject ?? localUser;
    if (!ownerId) return NextResponse.json({ error: "unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
    const body = (await req.json()) as { channel?: string; instrument?: string; amountFen?: number };
    const scene = detectScene(req.headers.get("user-agent") || "");
    const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || undefined;
    const values = { channel: body.channel || "", instrument: body.instrument, amountFen: body.amountFen || 0, scene, clientIp };
    const result = binding ? await createControlSubjectOrder({ ...values, binding }) : await createPaymentOrder({ ...values, userId: ownerId });
    return NextResponse.json({ ...result, ownerId }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof PaymentError) return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    if (error instanceof ControlCallError) return NextResponse.json({ error: "支付服务暂时不可用" }, { status: error.status === 401 || error.status === 403 || error.status === 409 ? error.status : 503, headers: { "Cache-Control": "no-store" } });
    throw error;
  }
}
