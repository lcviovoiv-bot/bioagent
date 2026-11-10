import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { biomniFileView, fileList, fileView, parseFilesLimit } from "@/lib/api-keys/files";
import { coveredProjectFiles, fileMirrorMode, findMirroredFileCursor } from "@/lib/biomni/entity-store";
import {
  createPublicUploadIntent,
  parseCreateFileInput,
  publicUploadFailure,
} from "@/lib/api-keys/uploads";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * WP7-b: `GET /experimental/files?project_id=` (FileList).
 *
 * Files are projected from project DatasetObjects (the real project data model),
 * newest first with limit + before/after cursors.
 */
export async function GET(req: Request) {
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "read"));
  if (limited) return limited;

  const url = new URL(req.url);
  const projectId = url.searchParams.get("project_id") ?? "";
  if (!ID.test(projectId)) return apiError("invalid_project_id", 400);
  const limit = parseFilesLimit(url.searchParams.get("limit"));
  if (limit === null) return apiError("invalid_limit", 400);

  const project = await prisma.project.findFirst({ where: { id: projectId, userId: identity.userId }, select: { id: true } });
  if (!project) return apiError("project_not_found", 404);

  if (await fileMirrorMode(projectId) === "biomni") {
    const beforeId = url.searchParams.get("before_id");
    const afterId = url.searchParams.get("after_id");
    const cursorId = beforeId ?? afterId;
    if (cursorId !== null && !ID.test(cursorId)) return apiError("invalid_cursor", 400);
    const cursor = cursorId ? await findMirroredFileCursor(projectId, cursorId) : null;
    if (cursorId && !cursor) return apiError("cursor_not_found", 404);
    const page = await coveredProjectFiles({
      projectId,
      limit,
      before: beforeId && cursor ? { id: cursor.publicId, createdAt: cursor.createdAt } : null,
      after: afterId && cursor ? { id: cursor.publicId, createdAt: cursor.createdAt } : null,
    });
    if (page) return apiJson(fileList(page.rows.map(biomniFileView), page.hasMore));
  }

  const beforeId = url.searchParams.get("before_id");
  const afterId = url.searchParams.get("after_id");
  const cursorId = beforeId ?? afterId;
  if (cursorId !== null && !ID.test(cursorId)) return apiError("invalid_cursor", 400);

  let cursorWhere = {};
  if (cursorId) {
    const cursor = await prisma.datasetObject.findFirst({
      where: { id: cursorId, dataset: { projectId, userId: identity.userId } },
      select: { createdAt: true, id: true },
    });
    if (!cursor) return apiError("cursor_not_found", 404);
    cursorWhere = beforeId
      ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { id: { lt: cursor.id } }] }] }
      : { OR: [{ createdAt: { gt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { id: { gt: cursor.id } }] }] };
  }

  const rows = await prisma.datasetObject.findMany({
    where: { dataset: { projectId, userId: identity.userId }, ...cursorWhere },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1,
    select: { id: true, name: true, sizeBytes: true, createdAt: true, dataset: { select: { projectId: true } } },
  });
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return apiJson(fileList(page.map(fileView), hasMore));
}

/**
 * WP7-b: `POST /experimental/files` (CreateFileRequest -> UploadIntent).
 *
 * Starts a chunked upload session in the caller's project and returns the
 * contract intent. The three upload steps then reuse the product's chunked byte
 * plane (`src/lib/uploads/session.ts`):
 * `POST /files/{id}/parts` mints part URLs, the client PUTs each part, and
 * `POST /files/{id}/finalize` assembles and registers the `ProjectFile`.
 *
 * Every intent is `upload_type: "multipart"` (1 part for files up to 8 MiB):
 * this deployment has no object store, so there is no presigned single POST to
 * hand out; the protocol is the same for small and large files.
 */
export async function POST(req: Request) {
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  const blocked = apiMaintenanceBlocked("POST /api/v1/experimental/files");
  if (blocked) return blocked;
  if (!hasScope(identity.scopes, "tasks:write")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "upload"));
  if (limited) return limited;

  const body: unknown = await req.json().catch(() => null);
  const parsed = parseCreateFileInput(body);
  if (!parsed.ok) return apiError(parsed.error, 400);

  const project = await prisma.project.findFirst({
    where: { id: parsed.value.projectId, userId: identity.userId },
    select: { id: true },
  });
  if (!project) return apiError("project_not_found", 404);

  try {
    const intent = await createPublicUploadIntent({
      userId: identity.userId,
      projectId: project.id,
      filename: parsed.value.filename,
      sizeBytes: parsed.value.sizeBytes,
      mimeType: parsed.value.mimeType,
    });
    return apiJson(intent);
  } catch (error) {
    const failure = publicUploadFailure(error);
    if (failure) return apiError(failure.code, failure.status);
    throw error;
  }
}
