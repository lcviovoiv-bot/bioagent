import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";
import { listSessionSummaries } from "../../../sessions/_lib/session-store";
import { parseBooleanFlag, parsePagination } from "../../../sessions/_lib/sessions";

/**
 * `GET /api/agent/projects/[id]/sessions` —— 项目内会话集合（对齐上游
 * `/v2/agent/projects/{p}/sessions`）。
 *
 * 权限走 `resolveProjectAccess`：owner/editor/viewer 都能读，`none` 一律 404
 * （不是 403——不泄露「这个项目存在但不是你的」）。
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await params;
  const access = await resolveProjectAccess(userId, id);
  if (!access || !canReadProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }

  const url = new URL(req.url);
  const { take, skip } = parsePagination(url.searchParams, { take: 20, max: 100 });
  const includeArchived = parseBooleanFlag(url.searchParams.get("includeArchived"));
  const statuses = (url.searchParams.get("status") ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

  const page = await listSessionSummaries({
    userId: access.project.userId,
    projectId: id,
    take,
    skip,
    includeArchived,
    statuses,
  });

  return NextResponse.json({
    projectId: id,
    role: access.role,
    ...page,
  });
}
