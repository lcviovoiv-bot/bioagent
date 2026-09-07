import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import { confirmReceive, getOrder, mockPay, serializeOrder } from "@/lib/tools";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const o = await getOrder(DEMO_USER_ID, id);
  if (!o) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json(serializeOrder(o as never));
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json()) as { action?: string; method?: string };
  if (body.action === "pay") {
    const o = await mockPay(DEMO_USER_ID, id, body.method === "transfer" ? "transfer" : "wechat");
    const full = await getOrder(DEMO_USER_ID, o.id);
    return NextResponse.json(serializeOrder(full as never));
  }
  if (body.action === "confirm") {
    await confirmReceive(DEMO_USER_ID, id);
    const full = await getOrder(DEMO_USER_ID, id);
    return NextResponse.json(serializeOrder(full as never));
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
