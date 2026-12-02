import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";
import { listProjectResults } from "@/lib/projects/results";

/**
 * `GET /api/projects/[id]/results/proposals` —— 待处理的结果提案。
 *
 * 对齐上游 `GET /v2/projects/{p}/project-files/proposals`：任务产物先以「提案」
 * 形式出现，用户发布或忽略后才进 `publications`。提案是派生结果（`out/` 下
 * 未发布未忽略的产物），不单独存表，所以不需要分页游标以外的东西。
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await params;
  const access = await resolveProjectAccess(userId, id);
  if (!access || !canReadProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }

  const { proposals } = await listProjectResults(id);
  return NextResponse.json(
    { projectId: id, proposals, total: proposals.length },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
