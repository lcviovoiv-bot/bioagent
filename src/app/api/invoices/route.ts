import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { listInvoiceDashboard } from "@/lib/billing/invoice";

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return NextResponse.json({ error: "请先登录" }, { status: 401 });
  try {
    const data = await listInvoiceDashboard(userId);
    return NextResponse.json(data);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "加载失败" }, { status: 400 });
  }
}
