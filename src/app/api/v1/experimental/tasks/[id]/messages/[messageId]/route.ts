import { prisma } from "@/lib/db";
import { apiError, apiJson, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { messageRecordView, messageView } from "@/lib/api-keys/public-view";
import { findMessages } from "@/lib/biomni/entity-store";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * WP7-b: `GET /experimental/tasks/{task_id}/messages/{message_id}`.
 *
 * Message cancellation lives on the contract path
 * `.../messages/{message_id}/cancel` (see `./cancel/route.ts`); this route is the
 * read-only neighbour, matching the captured OpenAPI document.
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string; messageId: string }> },
) {
  const { id, messageId } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  if (!ID.test(messageId)) return apiError("invalid_message_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "read"));
  if (limited) return limited;

  const task = await prisma.conversation.findFirst({
    where: { id, userId: identity.userId },
    select: { id: true },
  });
  if (!task) return apiError("task_not_found", 404);
  const message = await prisma.message.findFirst({ where: { id: messageId, conversationId: id } });
  if (!message) return apiError("message_not_found", 404);
  const mirrored = await findMessages([message.id]);
  const row = mirrored.get(message.id);
  return apiJson(row ? messageRecordView(row, id) : messageView(message, id));
}
