import { NextResponse } from "next/server";
import { adminRead } from "@/lib/admin/surface/gate";
import { SKILL_VISIBILITIES, listSkills, type SkillVisibility } from "@/lib/admin/surface/skills";
import { fail, queryOf } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/skills/visibility-search` —— 按可见性/组织检索技能。
 *
 * `visibility` 必填（private/org/public），可选 `orgId` 过滤共享范围、
 * `q` 关键词。返回条目带 `matchedBy`，说明命中的是可见性还是组织共享。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.skills.visibility-search.read");
  if (gate instanceof NextResponse) return gate;
  const q = queryOf(req);
  const visibilityRaw = q.get("visibility") ?? "";
  if (!(SKILL_VISIBILITIES as readonly string[]).includes(visibilityRaw)) return fail("visibility_required");
  const visibility = visibilityRaw as SkillVisibility;
  const orgId = (q.get("orgId") ?? "").trim();

  const report = await listSkills({ q: q.get("q") ?? "", visibility, limit: 200, offset: 0 });
  const items = report.items
    .filter((item) => (orgId ? item.sharedOrgIds.includes(orgId) : true))
    .map((item) => ({
      ...item,
      matchedBy: orgId && item.sharedOrgIds.includes(orgId) ? "shared-org" : "visibility",
    }));

  return NextResponse.json({
    items,
    total: items.length,
    visibility,
    orgId: orgId || null,
    notice: "共享范围来自 PlatformConfig(skills/shared-access) 与逐技能 visibility 配置的并集。",
  });
}
