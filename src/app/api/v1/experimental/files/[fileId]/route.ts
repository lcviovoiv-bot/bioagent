import { prisma } from "@/lib/db";
import { apiError, apiJson, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { fileView, projectFileView } from "@/lib/api-keys/files";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * WP7-b: `GET /experimental/files/{file_id}` (File).
 *
 * Two real sources are projected onto the contract's `File`:
 * - a project `DatasetObject` (registered input data), and
 * - a `ProjectFile` created by the public upload flow (`POST /files` +
 *   parts/finalize), which is the file the agent actually consumes.
 * A file owned by someone else answers 404, never 403.
 */
export async function GET(req: Request, ctx: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await ctx.params;
  if (!ID.test(fileId)) return apiError("invalid_file_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "read"));
  if (limited) return limited;

  const object = await prisma.datasetObject.findFirst({
    where: { id: fileId, dataset: { userId: identity.userId } },
    select: { id: true, name: true, sizeBytes: true, createdAt: true, dataset: { select: { projectId: true } } },
  });
  if (object) return apiJson(fileView(object));

  const uploaded = await prisma.projectFile.findFirst({
    where: { id: fileId, project: { userId: identity.userId } },
    select: { id: true, name: true, mime: true, size: true, createdAt: true, project: { select: { id: true } } },
  });
  if (uploaded) return apiJson(projectFileView(uploaded));

  return apiError("file_not_found", 404);
}
