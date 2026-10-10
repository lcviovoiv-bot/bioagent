import { NextResponse } from "next/server";
import { ControlCallError } from "@/lib/control/billing";
import { controlProxyEnabled } from "@/lib/control/config";
import { isPaymentChannel } from "@/lib/payments/catalog";
import { creditNotifyViaControl } from "@/lib/payments/control-credit";
import { PaymentError } from "@/lib/payments/orders";
import { creditVerifiedNotify, notifySuccessBody, verifyPaymentNotify } from "@/lib/payments/notify";

export const runtime = "nodejs";

export async function POST(req: Request, ctx: { params: Promise<{ channel: string }> }) {
  const { channel } = await ctx.params;
  if (!isPaymentChannel(channel)) {
    return NextResponse.json({ error: "unknown channel" }, { status: 404 });
  }
  const rawBody = await req.text();
  try {
    const verified = await verifyPaymentNotify({ channel, headers: req.headers, rawBody });
    const result = controlProxyEnabled() ? await creditNotifyViaControl(verified) : await creditVerifiedNotify(verified);
    const body = notifySuccessBody(channel, verified.mode);
    if (typeof body === "string") {
      return new NextResponse(body, {
        status: 200,
        headers: { "content-type": channel === "wechat" || channel === "wecom" ? "application/json" : "text/plain" },
      });
    }
    return NextResponse.json({ ...body, alreadyPaid: result.alreadyPaid, orderId: result.order.id });
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    if (e instanceof ControlCallError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
