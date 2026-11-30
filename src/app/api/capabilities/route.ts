import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { probeCapabilities } from "@/lib/capabilities/runtime";
import { resolveHpcEntitlement } from "@/lib/hpc/quota";

export const dynamic = "force-dynamic";

/**
 * `GET /api/capabilities` —— 本部署真实可用的 GPU/HPC 能力。
 *
 * 取代硬编码 fail-closed：GPU 是否可用由「配了哪个执行后端 + 探活结果」决定，而不是
 * 一个常量 false。账号级 entitlement（`gpu_access` / `hpc_pipeline_access`）与部署级
 * capability 是两个轴，响应里分开给出——把两者混为一个布尔是之前那个 bug 的根因。
 */
export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const entitlement = resolveHpcEntitlement({ userId });
  const capabilities = probeCapabilities({
    reach: {
      environment: process.env.NODE_ENV === "production" ? "production" : "development",
      gpuAccess: entitlement.gpuAccess,
    },
  });

  return NextResponse.json(
    {
      ...capabilities,
      entitlement: {
        gpu_access: entitlement.gpuAccess,
        hpc_pipeline_access: entitlement.hpcPipelineAccess,
      },
    },
    { headers: { "cache-control": "no-store" } },
  );
}
