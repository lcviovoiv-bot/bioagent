import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import {
  parseFinalizeInput,
  publicUploadFailure,
  verifyCompletedParts,
} from "@/lib/api-keys/uploads";
import { completeUploadSession } from "@/lib/uploads/session";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * WP7-b: `POST /experimental/files/{file_id}/finalize`
 * (FinalizeUploadRequest -> UploadFinalized).
 *
 * Validates the listed completed parts (S3-style `{part_number, etag}`), then
 * reuses `completeUploadSession` to assemble the parts, verify the total size and
 * hash, and register the `ProjectFile` the agent consumes. The response's
 * `file_id` is that `ProjectFile` id, which `GET /files/{file_id}` and
 * `GET /files/{file_id}/content` then resolve.
 */
export async function POST(req: Request, ctx: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await ctx.params;
  if (!ID.test(fileId)) return apiError("invalid_file_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  const blocked = apiMaintenanceBlocked("POST /api/v1/experimental/files/{file_id}/finalize");
  if (blocked) return blocked;
  if (!hasScope(identity.scopes, "tasks:write")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "upload"));
  if (limited) return limited;

  const raw = await req.text().catch(() => "");
  let body: unknown = undefined;
  if (raw.trim()) {
    try {
      body = JSON.parse(raw);
    } catch {
      return apiError("invalid_request_body", 400);
    }
  }
  const parsed = parseFinalizeInput(body);
  if (!parsed.ok) return apiError(parsed.error, 400);

  try {
    const session = await prisma.uploadSession.findUnique({
      where: { id: fileId },
      select: { id: true, userId: true, status: true, fileId: true, partCount: true, projectId: true },
    });
    if (!session || session.userId !== identity.userId) return apiError("file_not_found", 404);
    if (parsed.value.uploadId !== null && parsed.value.uploadId !== session.id) {
      return apiError("invalid_upload_id", 400);
    }
    if (session.status === "completed") {
      // Idempotent replay: a repeated finalize returns the same file.
      if (!session.fileId) return apiError("upload_conflict", 409);
      return apiJson({ type: "upload_finalized", file_id: session.fileId });
    }
    if (session.status !== "pending" && session.status !== "uploading") {
      return apiError("upload_conflict", 409);
    }
    // Only hashes the stored parts when the client sends its completed-part list.
    if (parsed.value.parts) {
      await verifyCompletedParts(
        { userId: session.userId, projectId: session.projectId, id: session.id, partCount: session.partCount },
        parsed.value.parts,
      );
    }
    const result = await completeUploadSession({ userId: session.userId, uploadId: session.id });
    return apiJson({ type: "upload_finalized", file_id: result.file.id });
  } catch (error) {
    const failure = publicUploadFailure(error);
    if (failure) return apiError(failure.code, failure.status);
    throw error;
  }
}
