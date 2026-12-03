import { prisma } from "@/lib/db";
import { apiError, apiJson, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { enrichRegisteredResultFiles, resultFilesForMessage, resultsList } from "@/lib/api-keys/results";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const TAKE_MESSAGES = 50;

function parseLimit(raw: string | null): number | null {
  if (raw === null) return 20;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 && value <= 100 ? value : null;
}

/**
 * WP7-b: `GET /experimental/tasks/{task_id}/results` (ResultList).
 *
 * Result files are projected from assistant payload artifacts, newest message
 * first; `limit` bounds the number of result files returned.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const quota = publicApiLimiter(identity.keyId, "read");
  const limited = apiRateLimited(quota);
  if (limited) return limited;

  const task = await prisma.conversation.findFirst({
    where: { id, userId: identity.userId },
    select: { id: true, userId: true, projectId: true },
  });
  if (!task) return apiError("task_not_found", 404);
  const limit = parseLimit(new URL(req.url).searchParams.get("limit"));
  if (limit === null) return apiError("invalid_limit", 400);

  const messages = await prisma.message.findMany({
    where: { conversationId: id, role: "assistant" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: TAKE_MESSAGES,
    select: { id: true, payload: true, createdAt: true, aiDisclosure: true },
  });
  const files = messages.flatMap((message) =>
    resultFilesForMessage(message).map((file) => ({ ...file, ai_disclosure: file.ai_disclosure && { ...file.ai_disclosure, task_id: id } })),
  );
  const hasMore = files.length > limit;
  const page = hasMore ? files.slice(0, limit) : files;
  return apiJson(resultsList(await enrichRegisteredResultFiles(prisma, task, messages, page), hasMore));
}
