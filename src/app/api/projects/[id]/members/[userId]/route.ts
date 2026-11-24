import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin } from "@/lib/settings/http";
import { ProjectMemberError, removeProjectMember } from "@/lib/projects/members";

export const dynamic = "force-dynamic";

/** DELETE /api/projects/[id]/members/[userId]   撤销项目成员（对齐上游同路径 DELETE）。 */
export async function DELETE(req: Request, ctx: { params: Promise<{ id: string; userId: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const { id, userId: target } = await ctx.params;
  try {
    const result = await removeProjectMember(userId, id, target);
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ProjectMemberError) return NextResponse.json({ error: error.code }, { status: error.status });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
