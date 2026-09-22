import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { CHANNEL_LABEL, CHANNEL_PLAN, PAYMENT_CHANNELS } from "@/lib/payments/catalog";
import { createPaymentOrder, listPaymentOrders, PaymentError } from "@/lib/payments/orders";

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
  try {
    const result = await createPaymentOrder({
      userId,
      channel: body.channel || "",
      instrument: body.instrument,
      amountFen: body.amountFen || 0,
    });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
