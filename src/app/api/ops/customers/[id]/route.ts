import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getCustomerDetail } from "@/lib/ops/customers";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const { id } = await ctx.params;
  const detail = await getCustomerDetail(id);
  if (!detail) return NextResponse.json({ error: "客户不存在" }, { status: 404 });

  return NextResponse.json({
    ...detail,
    admin: gate.admin.username,
  });
}
