import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";
import { listProjectResults } from "@/lib/projects/results";

/**
 * `GET /api/projects/[id]/results/publications` —— 已发布的结果。
 *
 * 对齐上游 `GET /v2/projects/{p}/project-files/publications`。只回「已发布且
 * 未撤下」的行；撤下的留在表里（`unpublishedAt`）用于 `revisions`。
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await params;
  const access = await resolveProjectAccess(userId, id);
  if (!access || !canReadProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }

  const { publications } = await listProjectResults(id);
  return NextResponse.json(
    { projectId: id, publications, total: publications.length },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
