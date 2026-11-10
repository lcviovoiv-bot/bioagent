import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { parseProjectsLimit, projectList, projectRecordView, projectView, validateCreateProjectInput } from "@/lib/api-keys/projects";
import { findProjects, mirrorProjectSafe } from "@/lib/biomni/entity-store";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** WP7-b: `GET /projects` (ProjectList). */
export async function GET(req: Request) {
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "projects:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "read"));
  if (limited) return limited;

  const url = new URL(req.url);
  const limit = parseProjectsLimit(url.searchParams.get("limit"));
  if (limit === null) return apiError("invalid_limit", 400);
  const beforeId = url.searchParams.get("before_id");
  const afterId = url.searchParams.get("after_id");
  const cursorId = beforeId ?? afterId;
  if (cursorId !== null && !ID.test(cursorId)) return apiError("invalid_cursor", 400);

  let cursorWhere = {};
  if (cursorId) {
    const cursor = await prisma.project.findFirst({
      where: { id: cursorId, userId: identity.userId },
      select: { createdAt: true, id: true },
    });
    if (!cursor) return apiError("cursor_not_found", 404);
    cursorWhere = beforeId
      ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { id: { lt: cursor.id } }] }] }
      : { OR: [{ createdAt: { gt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { id: { gt: cursor.id } }] }] };
  }

  const rows = await prisma.project.findMany({
    where: { userId: identity.userId, ...cursorWhere },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: { id: true, name: true, description: true, createdAt: true },
  });
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const mirrored = await findProjects(page.map((row) => row.id));
  return apiJson(projectList(page.map((row) => {
    const project = mirrored.get(row.id);
    return project ? projectRecordView(project) : projectView(row);
  }), hasMore));
}

/** WP7-b: `POST /projects` (CreateProjectRequest). */
export async function POST(req: Request) {
  const blocked = apiMaintenanceBlocked("POST /api/v1/projects");
  if (blocked) return blocked;
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "projects:write")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "write"));
  if (limited) return limited;

  const body: unknown = await req.json().catch(() => null);
  const parsed = validateCreateProjectInput(body);
  if (!parsed.ok) return apiError(parsed.error, 400);

  const created = await prisma.project.create({
    data: { userId: identity.userId, name: parsed.value.title, description: parsed.value.description },
    select: { id: true, userId: true, name: true, description: true, createdAt: true },
  });
  await mirrorProjectSafe(created, true);
  const mirrored = await findProjects([created.id]);
  const project = mirrored.get(created.id);
  return apiJson(project ? projectRecordView(project) : projectView(created), 201);
}
