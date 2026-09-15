import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { upsertInvoiceProfile } from "@/lib/billing/invoice";
import { invoiceErrorResponse } from "@/lib/api";

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  try {
    const body = await req.json();
    const profile = await upsertInvoiceProfile(userId, body);
    return NextResponse.json({ profile });
  } catch (e) {
    return invoiceErrorResponse(e);
  }
}
