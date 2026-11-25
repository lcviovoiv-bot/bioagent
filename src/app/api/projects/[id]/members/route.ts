import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin } from "@/lib/settings/http";
import { listProjectMembers, ProjectMemberError, upsertProjectMember } from "@/lib/projects/members";

export const dynamic = "force-dynamic";

/**
 * GET /api/projects/[id]/members          { members, candidates, isOwner }
 *     `candidates` 仅对有成员管理权的调用者返回，范围限于共同工作区。
 * PUT /api/projects/[id]/members         { userId|user_id, role: "viewer"|"editor"|"admin" }
 *
 * 只有归属人能授予或撤换 admin；个人工作区返回 403 `sharing_disabled_for_workspace`。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  try {
    const listing = await listProjectMembers(userId, id);
    return NextResponse.json(listing, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ProjectMemberError) return NextResponse.json({ error: error.code }, { status: error.status });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}

export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { userId?: unknown; user_id?: unknown; role?: unknown } | null;
  try {
    const member = await upsertProjectMember(userId, id, { userId: body?.userId ?? body?.user_id, role: body?.role });
    return NextResponse.json({ member }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ProjectMemberError) return NextResponse.json({ error: error.code }, { status: error.status });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
