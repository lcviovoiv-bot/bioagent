import { NextResponse } from "next/server";
import { readCapabilities } from "@/lib/runtime/capabilities";
import { readEnterpriseNotices } from "@/lib/runtime/enterprise-notices";
import { readEuAiActControls } from "@/lib/runtime/eu-ai-act";
import { readMaintenanceConfig } from "@/lib/runtime/maintenance";

export const dynamic = "force-dynamic";

/**
 * Liveness endpoint plus the runtime switches.
 *
 * Both blobs are read per request (no build-time inlining), which is the part
 * #496 WP7-i / WP7-k asks for. `status` stays "ok" while the process serves
 * traffic; consumers that need to gate writes should read `maintenance.enabled`,
 * and feature surfaces should read `capabilities`.
 */
export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      maintenance: readMaintenanceConfig(),
      capabilities: readCapabilities(),
      enterprise: readEnterpriseNotices(),
      euAiAct: readEuAiActControls(),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
