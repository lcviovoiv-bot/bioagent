import { NextResponse } from "next/server";
import { badRequest, requireOwnedConversation } from "../../sessions/_lib/guard";
import { isSessionVisibility, prismaSessionStateStore } from "../../sessions/_lib/session-state";

/**
 * `POST /api/agent/[id]/visibility` —— 会话可见性。
 *
 * 三态，空串代表「继承项目默认」，与 `SessionVisibility` 的定义一致：
 *  * `""`       —— 未设置，按项目（`Project.workspaceAccess`）判定；
 *  * `private`  —— 仅自己；
 *  * `project`  —— 项目成员可见（仍受项目访问权约束，不会越权放大）。
 *
 * 不收 `public`：上游没有「公开单个会话」的形态（公开分享走 share/replay 另一套
 * 端点），在这里悄悄加一档等于开了一个没有审计的读取面。
 */
const VISIBILITY_VALUES = new Set(["", "private", "project"]);

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const visibility = typeof body.visibility === "string" ? body.visibility : null;
  if (visibility === null || !VISIBILITY_VALUES.has(visibility) || !isSessionVisibility(visibility)) {
    return badRequest("visibility_invalid");
  }

  const state = await prismaSessionStateStore().patch(id, { visibility });
  return NextResponse.json({ sessionId: id, visibility: state.visibility });
}
