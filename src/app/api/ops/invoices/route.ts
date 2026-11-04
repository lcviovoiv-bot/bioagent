import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listOpsInvoices } from "@/lib/ops/invoices";
import { recordOpsRead } from "@/lib/ops/read-audit";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const q = url.searchParams.get("q") || undefined;
  const status = url.searchParams.get("status") || undefined;
  const take = Number(url.searchParams.get("take") || "40");
  const skip = Number(url.searchParams.get("skip") || "0");
  const page = {
    take: Number.isFinite(take) ? take : 40,
    skip: Number.isFinite(skip) ? skip : 0,
  };

  const { requests, total } = await listOpsInvoices({
    q,
    status,
    take: page.take,
    skip: page.skip,
  });

  // Invoice rows carry tax ids, emails and payment links. Attribute the read by
  // filter/paging/row counts only — never echo the keyword or any snapshot.
  await recordOpsRead({
    adminUserId: gate.admin.id,
    action: "ops.invoices.read",
    note: `status=${status ?? "-"}; q=${q ? "set" : "none"}; take=${page.take}; skip=${page.skip}; rows=${requests.length}; total=${total}`,
    context: { status: status ?? null, qProvided: Boolean(q), take: page.take, skip: page.skip },
  });

  return NextResponse.json({
    requests,
    total,
    admin: gate.admin.username,
  });
}
