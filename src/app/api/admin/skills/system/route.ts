import { NextResponse } from "next/server";
import { adminRead } from "@/lib/admin/surface/gate";
import { listSkills } from "@/lib/admin/surface/skills";
import { queryOf, readPage } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/skills/system` —— 系统技能（本地索引来源）。
 *
 * 与 `/admin/skills?provenance=system` 数据源相同，独立成端点是为了让上游资源名
 * 能一一对上。这里额外给出共享授权文档，便于判断“系统技能对哪些组织开放”。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.skills.system.read");
  if (gate instanceof NextResponse) return gate;
  const q = queryOf(req);
  const { limit, offset } = readPage(req);
  const report = await listSkills({ q: q.get("q") ?? "", provenance: "system", limit, offset });
  return NextResponse.json({
    ...report,
    notice: "系统技能来自本地索引（BIOAGENT_SKILLS）；sharedOrgIds 是运营配置的共享范围，不是上游授权记录。",
  });
}
