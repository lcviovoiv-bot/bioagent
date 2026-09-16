import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { deleteInvoiceProfile, upsertInvoiceProfile } from "@/lib/billing/invoice";
import { invoiceErrorResponse } from "@/lib/api";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const { id } = await ctx.params;
  try {
    const body = await req.json();
    const profile = await upsertInvoiceProfile(userId, body, id);
    return NextResponse.json({ profile });
  } catch (e) {
    return invoiceErrorResponse(e);
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireUserId(req);
  if (!userId) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  const { id } = await ctx.params;
  try {
    const result = await deleteInvoiceProfile(userId, id);
    return NextResponse.json(result);
  } catch (e) {
    return invoiceErrorResponse(e);
  }
}
