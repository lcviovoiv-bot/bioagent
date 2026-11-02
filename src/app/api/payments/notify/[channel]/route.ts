import { NextResponse } from "next/server";
import { ControlCallError } from "@/lib/control/billing";
import { isPaymentChannel } from "@/lib/payments/catalog";
import { creditVerifiedControlSubject } from "@/lib/payments/control-subject-runtime";
import { ControlSubjectPaymentError } from "@/lib/payments/control-subject-callback";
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
    // The migration reserves cpo_ exclusively for the control-owned table.
    // Never choose the financial authority from a mutable runtime flag.
    const result = verified.orderId.startsWith("cpo_") ? await creditVerifiedControlSubject(verified) : await creditVerifiedNotify(verified);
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
    if (e instanceof ControlSubjectPaymentError) {
      return NextResponse.json({ error: "control_payment_unavailable" }, { status: e.status });
    }
    if (e instanceof ControlCallError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    // Database/transport uncertainty is retryable; do not expose SQL or return success.
    return NextResponse.json({ error: "payment_notify_unavailable" }, { status: 503 });
  }
}
