import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { walletAuthority } from "@/lib/control/wallet-authority";
import { completeSandboxViaControl } from "@/lib/payments/control-credit";
import { completeSandboxPayment, PaymentError } from "@/lib/payments/orders";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  // Production credits through Go only; the Prisma path is a test fixture.
  if (walletAuthority() === "control") return completeSandboxViaControl(req, id);
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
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
