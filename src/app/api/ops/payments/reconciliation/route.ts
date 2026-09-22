import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listPaymentReconciliation } from "@/lib/payments/reconcile";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const take = Number(url.searchParams.get("take") || "40");
  const report = await listPaymentReconciliation(Number.isFinite(take) ? take : 40);
  return NextResponse.json({ ...report, admin: gate.admin.username });
}
