import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { suggestTasks } from "@/lib/user/self-service/onboarding";
import { prisma } from "@/lib/db";
import { queryOf } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `GET /api/users/me/onboarding/suggest-tasks` —— 对应上游同名端点。
 *
 * 候选任务取自本地 pipeline 目录（真实可运行项），按领域去重。
 * 若该用户所在组织有领域限制（`OrganizationEntitlement` 存在的组织），
 * 会额外把 `organizationId` 带上，便于前端标注“需组织额度”。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const q = queryOf(req);
  const limit = Number(q.get("limit") ?? "3");
  const domain = q.get("domain") ?? undefined;
  const report = suggestTasks({ limit: Number.isFinite(limit) ? limit : 3, domain });

  const memberships = await prisma.organizationMember.findMany({
    where: { userId, status: "active" },
    select: { organizationId: true },
    take: 5,
  });

  return NextResponse.json({
    ...report,
    organizations: memberships.map((member) => member.organizationId),
    personalized: false,
    notice: report.notice + " 当前不做个性化排序：没有该用户的历史执行证据可用。",
  });
}
