import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { decodeReconciliationCursor, listPaymentReconciliation } from "@/lib/payments/reconcile";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const take = Number(url.searchParams.get("take") || "40");
  const cursor = url.searchParams.get("cursor") ?? undefined;
  if (cursor !== undefined) try { decodeReconciliationCursor(cursor); }
  catch { return NextResponse.json({ error: "invalid_reconciliation_cursor" }, { status: 400 }); }
  const report = await listPaymentReconciliation(Number.isFinite(take) ? take : 40, cursor);
  return NextResponse.json({ ...report, admin: gate.admin.username });
}
