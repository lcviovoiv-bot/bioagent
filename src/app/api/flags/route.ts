import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { evaluateFlags, FLAG_TRUTH_NAMESPACE } from "@/lib/agent/biomni/flag-truth";

export const dynamic = "force-dynamic";

/**
 * `GET /api/flags` — the BioAgent counterpart of upstream `GET /v2/flags`.
 *
 * Upstream answers 401 without a session and evaluates the 27 global flags for
 * the calling account; we do the same. Values come from the frozen truth table
 * (`flag-truth.ts`) unless PlatformConfig(namespace `flags`) holds an explicit
 * override — including the run-admission policy document, whose key is simply
 * not part of the upstream key set and therefore never leaks into the body.
 */
export async function GET(req: Request) {
  try {
    const userId = await requireLinkedUser(req);
    if (userId instanceof NextResponse) return userId;

    const rows = await prisma.platformConfig.findMany({
      where: { namespace: FLAG_TRUTH_NAMESPACE },
      select: { key: true, valueJson: true },
    });
    const overrides: Record<string, unknown> = {};
    for (const row of rows) {
      try {
        overrides[row.key] = JSON.parse(row.valueJson) as unknown;
      } catch {
        // A malformed document must not take the flag surface down; the key
        // simply keeps its frozen value.
      }
    }

    return NextResponse.json(evaluateFlags(overrides), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch {
    return NextResponse.json({ error: "flags_lookup_failed" }, { status: 503 });
  }
}
