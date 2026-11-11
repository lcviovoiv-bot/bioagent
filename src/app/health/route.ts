import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Process liveness for deploy probes and the host.
 * Runtime switches (maintenance, capabilities) stay on GET /api/health.
 */
export async function GET() {
  return NextResponse.json(
    { status: "ok" },
    { headers: { "cache-control": "no-store" } },
  );
}
