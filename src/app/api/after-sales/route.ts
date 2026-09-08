import { NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth";
import { applyAfterSale, listAfterSales } from "@/lib/tools";

export async function GET(req: Request) {
  const userId = (await resolveUserId(req))!;
  return NextResponse.json(await listAfterSales(userId));
}

export async function POST(req: Request) {
  const body = await req.json();
  const userId = (await resolveUserId(req, { bodyUserId: body.userId }))!;
  const row = await applyAfterSale(userId, {
    orderId: body.orderId,
    type: body.type || "return",
    reason: body.reason || "",
    opened: Boolean(body.opened),
    batchNo: body.batchNo,
  });
  return NextResponse.json(row);
}
