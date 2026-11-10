import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { projectRecordView, projectView, validateUpdateProjectInput } from "@/lib/api-keys/projects";
import { findProjects, forgetProjectSafe, mirrorProjectSafe } from "@/lib/biomni/entity-store";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** WP7-b: `GET /projects/{project_id}` (Project). */
export async function GET(req: Request, ctx: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await ctx.params;
  if (!ID.test(projectId)) return apiError("invalid_project_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "projects:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "read"));
  if (limited) return limited;

  const project = await prisma.project.findFirst({
    where: { id: projectId, userId: identity.userId },
    select: { id: true, name: true, description: true, createdAt: true },
  });
  if (!project) return apiError("project_not_found", 404);
  const mirrored = await findProjects([project.id]);
  const row = mirrored.get(project.id);
  return apiJson(row ? projectRecordView(row) : projectView(project));
}

/** WP7-b: `PUT /projects/{project_id}` (UpdateProjectRequest). */
export async function PUT(req: Request, ctx: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await ctx.params;
  if (!ID.test(projectId)) return apiError("invalid_project_id", 400);
  const blocked = apiMaintenanceBlocked("PUT /api/v1/projects/{project_id}");
  if (blocked) return blocked;
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "projects:write")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "write"));
  if (limited) return limited;

  const existing = await prisma.project.findFirst({ where: { id: projectId, userId: identity.userId }, select: { id: true } });
  if (!existing) return apiError("project_not_found", 404);
  const body: unknown = await req.json().catch(() => null);
  const parsed = validateUpdateProjectInput(body);
  if (!parsed.ok) return apiError(parsed.error, 400);

  const updated = await prisma.project.update({
    where: { id: projectId },
    data: {
      ...(parsed.value.title !== undefined ? { name: parsed.value.title } : {}),
      ...(parsed.value.description !== undefined ? { description: parsed.value.description } : {}),
    },
    select: { id: true, userId: true, name: true, description: true, createdAt: true },
  });
  await mirrorProjectSafe(updated, true);
  const mirrored = await findProjects([updated.id]);
  const row = mirrored.get(updated.id);
  return apiJson(row ? projectRecordView(row) : projectView(updated));
}

/**
 * WP7-b: `DELETE /projects/{project_id}` (ProjectDeleted).
 *
 * Datasets cascade with the project, but plans and jobs do not: deleting a
 * project that still owns them would either fail on the FK or silently orphan
 * work, so it answers 409 project_not_empty instead.
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await ctx.params;
  if (!ID.test(projectId)) return apiError("invalid_project_id", 400);
  const blocked = apiMaintenanceBlocked("DELETE /api/v1/projects/{project_id}");
  if (blocked) return blocked;
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "projects:write")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "cancel"));
  if (limited) return limited;

  const existing = await prisma.project.findFirst({ where: { id: projectId, userId: identity.userId }, select: { id: true } });
  if (!existing) return apiError("project_not_found", 404);
  const [plans, jobs] = await Promise.all([
    prisma.analysisPlan.count({ where: { projectId } }),
    prisma.job.count({ where: { projectId } }),
  ]);
  if (plans > 0 || jobs > 0) return apiError("project_not_empty", 409);

  await prisma.project.delete({ where: { id: projectId } });
  await forgetProjectSafe(projectId);
  return apiJson({ type: "project_deleted", id: projectId });
}
