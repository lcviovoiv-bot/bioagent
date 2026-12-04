import { NextResponse } from "next/server";
import { adminRead } from "@/lib/admin/surface/gate";
import { listSkills } from "@/lib/admin/surface/skills";
import { prisma } from "@/lib/db";
import { queryOf, readPage } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET /api/admin/skills/user-created` —— 用户自建技能。
 *
 * 我们的判定口径：**出现在 `SkillPublicationRequest` 里、且不在本地系统索引里**的
 * skillId 就算用户自建（用户提交发布才会进这张表）。因此这个端点在不传 `all=1`
 * 时只返回“有发布申请”的集合，不会把系统技能混进来。
 */
export async function GET(req: Request) {
  const gate = await adminRead(req, "admin.skills.user-created.read");
  if (gate instanceof NextResponse) return gate;
  const q = queryOf(req);
  const { limit, offset } = readPage(req);
  const report = await listSkills({ q: q.get("q") ?? "", provenance: "user-created", limit, offset });

  const requests = await prisma.skillPublicationRequest.findMany({
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, skillId: true, requestedByUserId: true, status: true, createdAt: true, decidedAt: true },
  });

  return NextResponse.json({
    ...report,
    requests,
    notice: "user-created 的判定依据是发布申请表，不是文件系统扫描；申请被拒后技能仍会出现在这里（状态为 rejected）。",
  });
}
