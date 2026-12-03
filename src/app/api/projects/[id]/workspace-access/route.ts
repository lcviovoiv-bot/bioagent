import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin } from "@/lib/settings/http";
import { ProjectMemberError, readWorkspaceAccess, setWorkspaceAccess } from "@/lib/projects/members";

export const dynamic = "force-dynamic";

/**
 * GET    /api/projects/[id]/workspace-access   { role, canShareWithWorkspace }
 * PUT    /api/projects/[id]/workspace-access   { role: "" | "viewer" | "editor" }
 * DELETE /api/projects/[id]/workspace-access   回到 Only people invited
 *
 * `role` 三值与上游一致：`""` = Only people invited，`viewer` = Everyone Viewer，
 * `editor` = Everyone Editor。`canShareWithWorkspace` 由组织开关
 * `only_admins_can_share_projects_with_workspace` 决定，非管理员置非空会被拒。
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  try {
    const access = await readWorkspaceAccess(userId, id);
    return NextResponse.json(access, { headers: { "Cache-Control": "private, no-store" } });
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
  const body = (await req.json().catch(() => null)) as { role?: unknown } | null;
  try {
    const access = await setWorkspaceAccess(userId, id, body?.role ?? "");
    return NextResponse.json(access, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ProjectMemberError) return NextResponse.json({ error: error.code }, { status: error.status });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
  } catch {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const { id } = await ctx.params;
  try {
    const access = await setWorkspaceAccess(userId, id, "");
    return NextResponse.json(access, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof ProjectMemberError) return NextResponse.json({ error: error.code }, { status: error.status });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
