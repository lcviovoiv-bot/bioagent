import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listOpsInvoices } from "@/lib/ops/invoices";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const q = url.searchParams.get("q") || undefined;
  const status = url.searchParams.get("status") || undefined;
  const take = Number(url.searchParams.get("take") || "40");
  const skip = Number(url.searchParams.get("skip") || "0");

  const { requests, total } = await listOpsInvoices({
    q,
    status,
    take: Number.isFinite(take) ? take : 40,
    skip: Number.isFinite(skip) ? skip : 0,
  });

  return NextResponse.json({
    requests,
    total,
    admin: gate.admin.username,
  });
}
