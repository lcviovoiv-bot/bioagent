import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";
import { listSessionSummaries } from "../../../agent/sessions/_lib/session-store";
import { parseBooleanFlag, parsePagination } from "../../../agent/sessions/_lib/sessions";

/**
 * `GET /api/projects/[id]/conversations` —— 项目命名空间下的会话列表。
 *
 * 与 `/api/agent/projects/[id]/sessions` 同一份数据、同一套分页与权限，差别只在
 * 命名空间：项目页读这条，agent 面（对上游 `/v2/agent/...`）读那条。两条都保留
 * 是因为这两种消费方对「会话」的字段期待不同，硬合并会让其中一边多背字段。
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
  const page = await listSessionSummaries({
    userId: access.project.userId,
    projectId: id,
    take,
    skip,
    includeArchived: parseBooleanFlag(url.searchParams.get("includeArchived")),
  });

  return NextResponse.json({ projectId: id, conversations: page.sessions, total: page.total, hasMore: page.hasMore });
}
