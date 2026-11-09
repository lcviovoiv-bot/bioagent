import { NextResponse } from "next/server";
import { readMaintenanceConfig } from "@/lib/runtime/maintenance";

export const dynamic = "force-dynamic";

/**
 * Liveness endpoint plus the runtime maintenance state.
 *
 * The maintenance notice is read per request (no build-time inlining), which is
 * the part #496 WP7-i asks for. `status` stays "ok" while the process serves
 * traffic; consumers that need to gate writes should read `maintenance.enabled`.
 */
export async function GET() {
  return NextResponse.json(
    { status: "ok", maintenance: readMaintenanceConfig() },
    { headers: { "cache-control": "no-store" } },
  );
}
