import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getOpsOverviewCounts } from "@/lib/ops/overview";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;

  const counts = await getOpsOverviewCounts();
  return NextResponse.json({
    counts,
    scope: "global",
    admin: gate.admin.username,
  });
}
