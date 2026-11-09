import { prisma } from "@/lib/db";
import { apiError, apiJson, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { createRateLimiter } from "@/lib/api-keys/rate-limit";

export const dynamic = "force-dynamic";

const limiter = createRateLimiter({ limit: 120, windowMs: 60_000 });
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function parseLimit(raw: string | null): number | null {
  if (raw === null) return 20;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= 100 ? value : null;
}

/**
 * WP7-b: `GET /experimental/tasks` from the captured OpenAPI contract.
 *
 * The public API is read-only today: `tasks:read` scope, project-scoped list,
 * newest first with `limit` / `before_id` / `after_id`. Response envelope
 * matches the reference (`type:"list"`, `data`, `has_more`, `first_id`,
 * `last_id`).
 */
export async function GET(req: Request) {
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);

  const decision = limiter(identity.keyId);
  if (!decision.allowed) return apiError("rate_limited", 429);

  const url = new URL(req.url);
  const projectId = url.searchParams.get("project_id") ?? "";
  if (!ID.test(projectId)) return apiError("invalid_project_id", 400);
  const limit = parseLimit(url.searchParams.get("limit"));
  if (limit === null) return apiError("invalid_limit", 400);

  const project = await prisma.project.findFirst({ where: { id: projectId, userId: identity.userId }, select: { id: true } });
  if (!project) return apiError("project_not_found", 404);

  const beforeId = url.searchParams.get("before_id");
  const afterId = url.searchParams.get("after_id");
  const cursorId = beforeId ?? afterId;
  if (cursorId !== null && !ID.test(cursorId)) return apiError("invalid_cursor", 400);

  let cursorWhere = {};
  if (cursorId) {
    const cursor = await prisma.conversation.findFirst({
      where: { id: cursorId, projectId, userId: identity.userId },
      select: { createdAt: true, id: true },
    });
    if (!cursor) return apiError("cursor_not_found", 404);
    // Newest first: `before_id` means "older than the cursor", `after_id` newer.
    cursorWhere = beforeId
      ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { id: { lt: cursor.id } }] }] }
      : { OR: [{ createdAt: { gt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { id: { gt: cursor.id } }] }] };
  }

  const rows = await prisma.conversation.findMany({
    where: { projectId, userId: identity.userId, ...cursorWhere },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: { id: true, title: true, createdAt: true, projectId: true },
  });
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const data = page.map((row) => ({
    id: row.id,
    type: "task" as const,
    created_at: row.createdAt.toISOString(),
    // Conversation rows do not track a run status; the API reports "completed"
    // rather than inventing one. Executions live in AgentRun.
    status: "completed" as const,
    project_id: row.projectId ?? projectId,
    title: row.title ?? "",
    platform: "api" as const,
  }));
  return apiJson({
    type: "list",
    data,
    has_more: hasMore,
    first_id: data[0]?.id ?? null,
    last_id: data[data.length - 1]?.id ?? null,
  });
}
