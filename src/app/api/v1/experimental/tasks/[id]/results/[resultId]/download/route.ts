import { prisma } from "@/lib/db";
import { apiError, apiJson, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { parseResultId, resultFilesForMessage } from "@/lib/api-keys/results";
import { findResultFile } from "@/lib/biomni/entity-store";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * WP7-b: `GET /experimental/tasks/{task_id}/results/{result_id}/download`
 * (ResultDownload). The URL is the product's own file href; it is returned as-is
 * and requires the web session, which the public API does not replace yet.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; resultId: string }> }) {
  const { id, resultId } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  const parsed = parseResultId(resultId);
  if (!parsed && !ID.test(resultId)) return apiError("invalid_result_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "download"));
  if (limited) return limited;

  const task = await prisma.conversation.findFirst({ where: { id, userId: identity.userId }, select: { id: true } });
  if (!task) return apiError("task_not_found", 404);
  const mirrored = await findResultFile(id, resultId);
  if (mirrored?.downloadPath) {
    return apiJson({ type: "result_download", result_id: resultId, download_url: mirrored.downloadPath });
  }
  if (!parsed) return apiError("result_not_found", 404);
  const message = await prisma.message.findFirst({
    where: { id: parsed.messageId, conversationId: id },
    select: { id: true, payload: true, createdAt: true, aiDisclosure: true },
  });
  if (!message) return apiError("result_not_found", 404);
  const file = resultFilesForMessage(message)[parsed.index];
  if (!file) return apiError("result_not_found", 404);
  return apiJson({ type: "result_download", result_id: resultId, download_url: file.download_url });
}
