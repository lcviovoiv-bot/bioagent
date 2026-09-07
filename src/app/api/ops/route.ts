import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { opsAdvance } from "@/lib/tools";
import { serializeOrder } from "@/lib/tools";

export async function GET() {
  const orders = await prisma.order.findMany({
    include: { items: true, shipments: true, payments: true, address: true },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(orders.map((o) => serializeOrder(o as never)));
}

export async function POST(req: Request) {
  const body = (await req.json()) as { orderId: string; action: "ship" | "receive_sample" | "finish_test" };
  try {
    const o = await opsAdvance(body.orderId, body.action);
    return NextResponse.json(o);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 400 });
  }
}
