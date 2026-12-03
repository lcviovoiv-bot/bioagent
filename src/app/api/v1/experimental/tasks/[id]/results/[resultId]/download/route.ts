import { prisma } from "@/lib/db";
import { apiError, apiJson, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { parseResultId, publicContentHref, resultFilesForMessage } from "@/lib/api-keys/results";
import { messageArtifacts } from "@/lib/agent/chat-message-view";
import { safeBlobSegments } from "@/lib/file-download";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * WP7-b: `GET /experimental/tasks/{task_id}/results/{result_id}/download`
 * (ResultDownload).
 *
 * Prefers a URL the bearer key can actually use: when the artifact carries the
 * registered `ProjectFile` id (kernel outputs do) and that row is the task's
 * canonical output, the public file-content route serves the bytes. Otherwise
 * the product's own file href is returned as-is; it still needs the web
 * session, which the public API does not replace yet.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; resultId: string }> }) {
  const { id, resultId } = await ctx.params;
  if (!ID.test(id)) return apiError("invalid_task_id", 400);
  const parsed = parseResultId(resultId);
  if (!parsed) return apiError("invalid_result_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const quota = publicApiLimiter(identity.keyId, "download");
  const limited = apiRateLimited(quota);
  if (limited) return limited;

  const task = await prisma.conversation.findFirst({
    where: { id, userId: identity.userId },
    select: { id: true, projectId: true },
  });
  if (!task) return apiError("task_not_found", 404);
  const message = await prisma.message.findFirst({
    where: { id: parsed.messageId, conversationId: id },
    select: { id: true, payload: true, createdAt: true, aiDisclosure: true },
  });
  if (!message) return apiError("result_not_found", 404);
  const file = resultFilesForMessage(message)[parsed.index];
  if (!file) return apiError("result_not_found", 404);

  const artifact = messageArtifacts(message.payload)[parsed.index] as { fileId?: unknown } | undefined;
  const artifactFileId = typeof artifact?.fileId === "string" ? artifact.fileId : "";
  if (artifactFileId && task.projectId && file.name) {
    const registered = await prisma.projectFile.findFirst({
      where: {
        id: artifactFileId,
        projectId: task.projectId,
        project: { userId: identity.userId },
        kind: { in: ["output", "plot"] },
      },
      select: { id: true, name: true, relPath: true },
    });
    const expected = [identity.userId, task.projectId, "out", id, file.name];
    const segments = registered ? safeBlobSegments(registered.relPath) : null;
    if (
      registered &&
      segments &&
      registered.name === file.name &&
      segments.length === expected.length &&
      segments.every((segment, i) => segment === expected[i])
    ) {
      return apiJson({ type: "result_download", result_id: resultId, download_url: publicContentHref(registered.id) });
    }
  }
  return apiJson({ type: "result_download", result_id: resultId, download_url: file.download_url });
}
