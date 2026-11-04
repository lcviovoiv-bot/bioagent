import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listOpsLedgers } from "@/lib/ops/ledgers";
import { recordOpsRead } from "@/lib/ops/read-audit";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const q = url.searchParams.get("q") || undefined;
  const kind = url.searchParams.get("kind") || undefined;
  const take = Number(url.searchParams.get("take") || "40");
  const skip = Number(url.searchParams.get("skip") || "0");
  const page = {
    take: Number.isFinite(take) ? take : 40,
    skip: Number.isFinite(skip) ? skip : 0,
  };

  const { ledgers, total } = await listOpsLedgers({
    q,
    kind,
    take: page.take,
    skip: page.skip,
  });

  // Ledger rows join the customer's phone/nickname. Log the filters and counts,
  // but never the keyword itself: `q` is often a phone number or a note body.
  await recordOpsRead({
    adminUserId: gate.admin.id,
    action: "ops.ledgers.read",
    note: `kind=${kind ?? "-"}; q=${q ? "set" : "none"}; take=${page.take}; skip=${page.skip}; rows=${ledgers.length}; total=${total}`,
    context: { kind: kind ?? null, qProvided: Boolean(q), take: page.take, skip: page.skip },
  });

  return NextResponse.json({
    ledgers,
    total,
    admin: gate.admin.username,
  });
}
