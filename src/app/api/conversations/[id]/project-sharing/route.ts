import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { canWriteProject, resolveProjectAccess } from "@/lib/projects/access";
import { assertSameOrigin, readJsonObject, requireSettingsUser, settingsError, settingsJson } from "@/lib/settings/http";

type Context = { params: Promise<{ id: string }> };
const fields = { projectId: true, sharedWithProjectId: true } as const;

export async function GET(req: Request, ctx: Context) {
  const userId = await requireSettingsUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  const task = await prisma.conversation.findFirst({ where: { id, userId }, select: fields });
  if (!task) return settingsJson({ error: "conversation_not_found" }, 404);
  return settingsJson({ projectId: task.projectId, shared: task.projectId !== null && task.sharedWithProjectId === task.projectId });
}

export async function PATCH(req: Request, ctx: Context) {
  const userId = await requireSettingsUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  try {
    assertSameOrigin(req);
    const { shared, projectId: expected } = await readJsonObject(req);
    if (typeof shared !== "boolean" || (expected !== undefined && typeof expected !== "string")) {
      return settingsJson({ error: "invalid_project_sharing" }, 400);
    }
    return await prisma.$transaction(async db => {
      const task = await db.conversation.findFirst({ where: { id, userId }, select: fields });
      if (!task) return settingsJson({ error: "conversation_not_found" }, 404);
      if (expected !== undefined && expected !== task.projectId) return settingsJson({ error: "project_changed" }, 409);
      if (shared) {
        if (!task.projectId) return settingsJson({ error: "project_required" }, 409);
        const access = await resolveProjectAccess(userId, task.projectId, db);
        if (!access || !canWriteProject(access.role)) return settingsJson({ error: "project_access_denied" }, 403);
      }
      const changed = await db.conversation.updateMany({
        where: { id, userId, projectId: task.projectId },
        data: { sharedWithProjectId: shared ? task.projectId : null },
      });
      return changed.count === 1 ? settingsJson({ shared }) : settingsJson({ error: "project_changed" }, 409);
    });
  } catch (error) {
    return settingsError(error);
  }
}
