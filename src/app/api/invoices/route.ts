import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { listInvoiceDashboard } from "@/lib/billing/invoice";

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    const data = await listInvoiceDashboard(userId);
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "加载失败" }, { status: 400 });
  }
}
