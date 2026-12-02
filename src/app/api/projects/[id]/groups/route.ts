import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { canReadProject, canWriteProject, resolveProjectAccess } from "@/lib/projects/access";
import { createProjectGroup, listProjectGroups } from "@/lib/projects/groups";
import { assertSameOrigin, settingsError } from "@/lib/settings/http";

/**
 * 项目任务分组集合。对齐上游 `GET|POST /v2/projects/{p}/groups`。
 *
 * 读：项目可见即可（成员/工作区可见都算）；写：`canWriteProject`
 * （owner/admin/editor），与「移任务分组」同一个闸门 —— 能改任务归属的人才能建分组。
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await params;
  const access = await resolveProjectAccess(userId, id);
  if (!access || !canReadProject(access.role)) {
    return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  }
  return NextResponse.json(
    { projectId: id, groups: await listProjectGroups(id) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await params;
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
  const result = await createProjectGroup(id, name);
  if (!result.ok) {
    const status = result.error === "name_taken" ? 409 : 400;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json({ group: result.value }, { status: 201 });
}
