import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { createProCheckout } from "@/lib/billing/pro-checkout";
import { isProCycle } from "@/lib/billing/pro-subscription";
import { PaymentError } from "@/lib/payments/orders";
import { detectScene } from "@/lib/payments/checkout";
import { maintenanceBlocked } from "@/lib/runtime/maintenance-http";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const blocked = maintenanceBlocked("pro-checkout");
  if (blocked) return blocked;
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  let body: { cycle?: unknown; channel?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  if (!isProCycle(body.cycle)) return NextResponse.json({ error: "invalid_cycle" }, { status: 400 });
  if (typeof body.channel !== "string" || !body.channel) return NextResponse.json({ error: "invalid_channel" }, { status: 400 });
  try {
    const scene = detectScene(req.headers.get("user-agent") || "");
    const clientIp =
      req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
      req.headers.get("x-real-ip") ||
      undefined;
    const result = await createProCheckout({ userId, cycle: body.cycle, channel: body.channel, scene, clientIp });
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof PaymentError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: { "Cache-Control": "no-store" } });
    }
    throw error;
  }
}
