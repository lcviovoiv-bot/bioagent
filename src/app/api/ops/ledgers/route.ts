import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { listOpsLedgers } from "@/lib/ops/ledgers";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const url = new URL(req.url);
  const q = url.searchParams.get("q") || undefined;
  const kind = url.searchParams.get("kind") || undefined;
  const take = Number(url.searchParams.get("take") || "40");
  const skip = Number(url.searchParams.get("skip") || "0");

  const { ledgers, total } = await listOpsLedgers({
    q,
    kind,
    take: Number.isFinite(take) ? take : 40,
    skip: Number.isFinite(skip) ? skip : 0,
  });

  return NextResponse.json({
    ledgers,
    total,
    admin: gate.admin.username,
  });
}
