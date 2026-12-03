import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { canWriteProject, resolveProjectAccess } from "@/lib/projects/access";
import { reorderProjectGroups } from "@/lib/projects/groups";
import { assertSameOrigin, settingsError } from "@/lib/settings/http";

/**
 * `POST /api/projects/[id]/groups/reorder` —— 对齐上游 `groups/reorder`。
 * body `{ order: string[] }`（全量 id 顺序）；不属于本项目的 id 被忽略。
 */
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
  const order = body && typeof body === "object" ? (body as { order?: unknown }).order : undefined;
  const result = await reorderProjectGroups(id, order);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  return NextResponse.json({ groups: result.value });
}
