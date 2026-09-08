import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { listOrders, serializeOrder } from "@/lib/tools";

export async function GET(req: Request) {
  const userId = (await resolveUserId(req))!;
  const status = new URL(req.url).searchParams.get("status") || undefined;
  const orders = await listOrders(userId, status);
  return NextResponse.json(orders.map((o) => serializeOrder(o as never)));
}
