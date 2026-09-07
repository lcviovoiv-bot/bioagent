import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import { getOrder, listOrders, serializeOrder } from "@/lib/tools";

export async function GET(req: Request) {
  const status = new URL(req.url).searchParams.get("status") || undefined;
  const orders = await listOrders(DEMO_USER_ID, status);
  return NextResponse.json(orders.map((o) => serializeOrder(o as never)));
}
