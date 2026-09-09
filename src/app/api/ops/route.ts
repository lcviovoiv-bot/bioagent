import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { isOpsOrderBucket, OPS_ORDER_BUCKET_STATUSES } from "@/lib/format";
import { requireOpsWrite } from "@/lib/ops-auth";
import { opsAdvance } from "@/lib/tools";
import { serializeOrder } from "@/lib/tools";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const bucketParam = searchParams.get("bucket");

  const where =
    bucketParam && isOpsOrderBucket(bucketParam)
      ? { status: { in: [...OPS_ORDER_BUCKET_STATUSES[bucketParam]] } }
      : undefined;

  const orders = await prisma.order.findMany({
    where,
    include: { items: true, shipments: true, payments: true, address: true },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json(orders.map((o) => serializeOrder(o as never)));
}

export async function POST(req: Request) {
  const auth = await requireOpsWrite(req, "orders");
  if ("error" in auth) return auth.error;

  const body = (await req.json()) as { orderId: string; action: "ship" | "receive_sample" | "finish_test" };
  try {
    const o = await opsAdvance(body.orderId, body.action);
    return NextResponse.json(o);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 400 });
  }
}
