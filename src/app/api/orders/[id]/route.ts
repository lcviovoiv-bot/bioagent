import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { confirmReceive, getOrder, mockPay, serializeOrder } from "@/lib/tools";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const userId = (await resolveUserId(req))!;
  const o = await getOrder(userId, id);
  if (!o) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json(serializeOrder(o as never));
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const body = (await req.json()) as { action?: string; method?: string; userId?: string };
  const userId = (await resolveUserId(req, { bodyUserId: body.userId }))!;
  if (body.action === "pay") {
    const o = await mockPay(userId, id, body.method === "transfer" ? "transfer" : "wechat");
    const full = await getOrder(userId, o.id);
    return NextResponse.json(serializeOrder(full as never));
  }
  if (body.action === "confirm") {
    await confirmReceive(userId, id);
    const full = await getOrder(userId, id);
    return NextResponse.json(serializeOrder(full as never));
  }
  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}
