import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { completeSandboxPayment, PaymentError } from "@/lib/payments/orders";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await ctx.params;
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
