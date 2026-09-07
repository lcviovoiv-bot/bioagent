import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import { applyAfterSale, listAfterSales } from "@/lib/tools";

export async function GET() {
  return NextResponse.json(await listAfterSales(DEMO_USER_ID));
}

export async function POST(req: Request) {
  const body = await req.json();
  const row = await applyAfterSale(DEMO_USER_ID, {
    orderId: body.orderId,
    type: body.type || "return",
    reason: body.reason || "",
    opened: Boolean(body.opened),
    batchNo: body.batchNo,
  });
  return NextResponse.json(row);
}
