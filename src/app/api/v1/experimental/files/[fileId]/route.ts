import { prisma } from "@/lib/db";
import { apiError, apiJson, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { fileView } from "@/lib/api-keys/files";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/** WP7-b: `GET /experimental/files/{file_id}` (File). */
export async function GET(req: Request, ctx: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await ctx.params;
  if (!ID.test(fileId)) return apiError("invalid_file_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  if (!publicApiLimiter(identity.keyId).allowed) return apiError("rate_limited", 429);

  const object = await prisma.datasetObject.findFirst({
    where: { id: fileId, dataset: { userId: identity.userId } },
    select: { id: true, name: true, sizeBytes: true, createdAt: true, dataset: { select: { projectId: true } } },
  });
  if (!object) return apiError("file_not_found", 404);
  return apiJson(fileView(object));
}
