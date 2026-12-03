import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { canWriteProject, resolveProjectAccess } from "@/lib/projects/access";
import { dismissProjectResult, publishProjectResult } from "@/lib/projects/results";
import { assertSameOrigin, settingsError } from "@/lib/settings/http";

/**
 * `POST /api/projects/[id]/results/proposals/[proposalId]` —— 发布或忽略一条结果提案。
 *
 * 对齐上游两条路由（`proposals/{pid}/publish`、`proposals/{pid}/dismiss`），
 * 这里收成一个 `action`：两条路径的鉴权与存在性检查完全一样，分成两个文件只会
 * 让「检查漏了一半」的概率翻倍。
 *
 * `proposalId` 就是 `ProjectFile.id`（提案是派生物，没有自己的 id）。
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; proposalId: string }> },
) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id, proposalId } = await params;
  try {
    assertSameOrigin(req);
  } catch (error) {
    return settingsError(error);
  }

  const body = await req.json().catch(() => null);
  const action = body && typeof (body as { action?: unknown }).action === "string" ? (body as { action: string }).action : "";

  const access = await resolveProjectAccess(userId, id);
  if (!access || !canWriteProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }

  if (action === "publish") {
    const result = await publishProjectResult({ projectId: id, fileId: proposalId, userId });
    if (!result.ok) {
      // `not_a_result` 是"这条文件不是任务产物"，是请求问题而不是"找不到"。
      return NextResponse.json({ error: result.error }, { status: result.error === "not_a_result" ? 400 : 404 });
    }
    return NextResponse.json({ publication: result.publication });
  }

  if (action === "dismiss") {
    const result = await dismissProjectResult({ projectId: id, fileId: proposalId });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
    return NextResponse.json({ dismissed: true });
  }

  return NextResponse.json({ error: "action_invalid" }, { status: 400 });
}
