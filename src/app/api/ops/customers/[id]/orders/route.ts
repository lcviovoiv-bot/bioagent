import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listCustomerOrders } from "@/lib/ops/customers";

const KINDS = new Set(["payment", "recharge", "bill", "all"]);

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const { id } = await ctx.params;
  const url = new URL(req.url);
  const kindRaw = (url.searchParams.get("kind") || "all").trim();
  const kind = KINDS.has(kindRaw) ? (kindRaw as "payment" | "recharge" | "bill" | "all") : "all";
  const status = url.searchParams.get("status") || undefined;
  const take = Number(url.searchParams.get("take") || "40");

  const orders = await listCustomerOrders({
    userId: id,
    kind,
    status,
    take: Number.isFinite(take) ? take : 40,
  });

  return NextResponse.json({
    userId: id,
    kind,
    status: status || null,
    ...orders,
    admin: gate.admin.username,
  });
}
