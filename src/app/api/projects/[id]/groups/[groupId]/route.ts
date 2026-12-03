import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { canWriteProject, resolveProjectAccess } from "@/lib/projects/access";
import { deleteProjectGroup, renameProjectGroup } from "@/lib/projects/groups";
import { assertSameOrigin, settingsError } from "@/lib/settings/http";

/**
 * `PATCH|DELETE /api/projects/[id]/groups/[groupId]` —— 改名 / 删除分组。
 * 对齐上游 `PATCH|DELETE /v2/projects/{p}/groups/{g}`。
 *
 * 删除只是解散分区：组内任务退回「未分组」，任务本身不删。
 */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; groupId: string }> },
) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id, groupId } = await params;
  try {
    assertSameOrigin(req);
  } catch (error) {
    return settingsError(error);
  }

  const access = await resolveProjectAccess(userId, id);
  if (!access || !canWriteProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const name = body && typeof body === "object" ? (body as { name?: unknown }).name : undefined;
  const result = await renameProjectGroup(id, groupId, name);
  if (!result.ok) {
    const status = result.error === "group_not_found" ? 404 : result.error === "name_taken" ? 409 : 400;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json({ group: result.value });
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string; groupId: string }> },
) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id, groupId } = await params;
  try {
    assertSameOrigin(req);
  } catch (error) {
    return settingsError(error);
  }

  const access = await resolveProjectAccess(userId, id);
  if (!access || !canWriteProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }

  const result = await deleteProjectGroup(id, groupId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ deleted: true });
}
