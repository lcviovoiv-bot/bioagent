import { NextResponse } from "next/server";
import { readCapabilities } from "@/lib/runtime/capabilities";
import { readEnterpriseNotices } from "@/lib/runtime/enterprise-notices";
import { readEuAiActControls } from "@/lib/runtime/eu-ai-act";
import { readMaintenanceConfig } from "@/lib/runtime/maintenance";

export const dynamic = "force-dynamic";

/**
 * Build anchor for the running process. Read per request from the environment
 * the deploy injected, never inlined at build time; an absent value is `null`
 * so prod can be told apart from a build that never stamped itself.
 */
function readBuildAnchor(): { commit: string | null; buildId: string | null; deployedAt: string | null } {
  const env = (value: string | undefined): string | null => value?.trim() || null;
  return {
    // Blank and absent mean the same thing: the deploy did not stamp this value,
    // so an empty BIOMNI_BUILD_COMMIT must not shadow the generic GIT_COMMIT.
    commit: env(process.env.BIOMNI_BUILD_COMMIT) ?? env(process.env.GIT_COMMIT),
    buildId: env(process.env.BIOMNI_BUILD_ID),
    deployedAt: env(process.env.BIOMNI_DEPLOYED_AT),
  };
}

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
      build: readBuildAnchor(),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
