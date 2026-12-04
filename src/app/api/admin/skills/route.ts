import { NextResponse } from "next/server";
import { adminRead } from "@/lib/admin/surface/gate";
import { SKILL_VISIBILITIES, listSkills, type SkillVisibility } from "@/lib/admin/surface/skills";
import { queryOf, readPage } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/skills` —— 对应上游同名端点。
 *
 * 全量技能目录：本地索引（system）+ 用户发布申请里出现过的技能（user-created），
 * 每条带 `provenance` / `visibility` / `sharedOrgIds` / `publicationStatus`。
 * `enabled` 只是本地目录登记状态，不代表可执行或已发布。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.skills.read");
  if (gate instanceof NextResponse) return gate;
  const q = queryOf(req);
  const { limit, offset } = readPage(req);
  const visibilityRaw = q.get("visibility") ?? "";
  const visibility = (SKILL_VISIBILITIES as readonly string[]).includes(visibilityRaw)
    ? (visibilityRaw as SkillVisibility)
    : undefined;
  const provenanceRaw = q.get("provenance");
  const provenance = provenanceRaw === "system" || provenanceRaw === "user-created" ? provenanceRaw : undefined;

  const report = await listSkills({ q: q.get("q") ?? "", visibility, provenance, limit, offset });
  return NextResponse.json({ ...report, visibilityOptions: SKILL_VISIBILITIES });
}
