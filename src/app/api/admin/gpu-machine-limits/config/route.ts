import { NextResponse } from "next/server";
import { adminRead } from "@/lib/admin/surface/gate";
import { configResource, readConfigResource } from "@/lib/admin/surface/config-resource";
import { fail } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/gpu-machine-limits/config` —— 对应上游 `/v2/admin/gpu-machine-limits/config`。
 *
 * 只读：默认值 + 已存配置合并后的文档。写入走 `/api/ops/biomni/config`
 * （super-admin + reason + expectedVersion + 事务内会话复核）。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.gpu-machine-limits.read");
  if (gate instanceof NextResponse) return gate;
  const def = configResource("gpu-machine-limits");
  if (!def) return fail("unknown_resource", 404);
  return NextResponse.json(await readConfigResource(def));
}
