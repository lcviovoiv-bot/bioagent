import { NextResponse } from "next/server";
import { coverageCounts } from "@/lib/pipelines/analysis-chain";
import {
  openclawCoverageWithFormalUse,
  openclawFormalCounts,
} from "@/lib/pipelines/formal-use";

export const dynamic = "force-dynamic";

/** OpenClaw 39 coverage + formalUse (wired ≠ compute-ready). */
export async function GET() {
  const rows = openclawCoverageWithFormalUse();
  return NextResponse.json({
    note: "status/coverage=implemented means wired; formalUse is runtime readiness",
    coverage: coverageCounts(),
    formalUse: openclawFormalCounts(),
    aliases: rows.map(({ publicBasis: _b, ...rest }) => rest),
  });
}
