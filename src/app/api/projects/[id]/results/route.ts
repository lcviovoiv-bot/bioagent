import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { canReadProject, resolveProjectAccess } from "@/lib/projects/access";
import { serializeFile } from "@/lib/uploads/session";
import { isHiddenRunArtifact } from "@/lib/files/hidden-artifacts";
import { parsePagination } from "../../../agent/sessions/_lib/sessions";
import { conversationIdFromPath, OUT_SEGMENT } from "../../_lib/paths";

/**
 * `GET /api/projects/[id]/results` —— 项目内「结果」集合。
 *
 * 「结果」不是新表：内核把产物写在 `out/<conversationId>/` 下，所以结果集合
 * = `ProjectFile` 里 `relPath` 含 `/out/` 的那部分，再按 `?conversationId=`
 * 收窄到单个任务。隐藏的运行产物（`.a1/`、临时 state 之类）由
 * `isHiddenRunArtifact` 统一挡掉——它在 projects 根端点上已经这么做，这里保持
 * 同一口径，避免「同一个文件在列表里有、在结果里没有」。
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
  const { take, skip } = parsePagination(url.searchParams, { take: 50, max: 200 });
  const rawConversation = url.searchParams.get("conversationId");
  const conversationId = rawConversation && /^[A-Za-z0-9_-]{1,64}$/.test(rawConversation) ? rawConversation : null;

  const where = {
    projectId: id,
    relPath: { contains: conversationId ? `${OUT_SEGMENT}${conversationId}/` : OUT_SEGMENT },
  };

  const [rows, total] = await Promise.all([
    prisma.projectFile.findMany({ where, orderBy: { createdAt: "desc" }, take, skip }),
    prisma.projectFile.count({ where }),
  ]);

  const results = rows
    .filter((file) => !isHiddenRunArtifact(file.name || file.relPath))
    .map((file) => ({ ...serializeFile(file), conversationId: conversationIdFromPath(file.relPath) }));

  return NextResponse.json({ projectId: id, results, total, take, skip });
}
