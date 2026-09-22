import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { controlProxyEnabled } from "@/lib/control/config";
import { completeSandboxViaControl } from "@/lib/payments/control-credit";
import { completeSandboxPayment, PaymentError } from "@/lib/payments/orders";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (controlProxyEnabled()) return completeSandboxViaControl(req, id);
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  try {
    const result = await completeSandboxPayment({ userId, orderId: id });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof PaymentError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
