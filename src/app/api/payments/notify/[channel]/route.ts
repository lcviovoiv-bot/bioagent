import { NextResponse } from "next/server";
import { ControlCallError } from "@/lib/control/billing";
import { isPaymentChannel } from "@/lib/payments/catalog";
import { creditVerifiedControlSubject } from "@/lib/payments/control-subject-runtime";
import { ControlSubjectPaymentError } from "@/lib/payments/control-subject-callback";
import { PaymentError } from "@/lib/payments/orders";
import { creditVerifiedNotify, notifySuccessBody, verifyPaymentNotify } from "@/lib/payments/notify";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

async function boundedBody(req: Request): Promise<string> {
  const limit=131072;
  if (!req.body) return "";
  const reader=req.body.getReader(), chunks: Uint8Array[]=[];
  let size=0;
  try {
    while (true) {
      const item=await reader.read();
      if (item.done) break;
      size+=item.value.byteLength;
      if (size>limit) { await reader.cancel(); throw new PaymentError("payment_notify_too_large",413); }
      chunks.push(item.value);
    }
  } finally { reader.releaseLock(); }
  try { return new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)); }
  catch { throw new PaymentError("payment_notify_invalid_encoding",400); }
}

export async function POST(req: Request, ctx: { params: Promise<{ channel: string }> }) {
  const { channel } = await ctx.params;
  if (!isPaymentChannel(channel)) {
    return NextResponse.json({ error: "unknown channel" }, { status: 404 });
  }
  try {
    const rawBody = await boundedBody(req);
    const verified = await verifyPaymentNotify({ channel, headers: req.headers, rawBody });
    if (verified.mode === "live") {
      // Evidence and the inbox case commit together. Acceptance is not a
      // provider ACK: the authenticated processing and alert path is pending.
      const { persistVerifiedPaymentNotice } = await import("@/lib/payments/recovery-runtime.mjs");
      await persistVerifiedPaymentNotice({ prisma, verified, rawBody, headers: req.headers });
      return NextResponse.json({ error: "payment_processing_pending" }, { status: 503 });
    }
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
