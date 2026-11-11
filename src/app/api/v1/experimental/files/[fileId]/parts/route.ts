import { prisma } from "@/lib/db";
import { apiError, apiJson, apiMaintenanceBlocked, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import {
  parsePartUrlsInput,
  partUploadUrl,
  publicUploadOrigin,
  signUploadPartToken,
} from "@/lib/api-keys/uploads";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * WP7-b: `POST /experimental/files/{file_id}/parts` (PartUrlsRequest ->
 * UploadPartUrls).
 *
 * Returns one presigned-PUT-style URL per requested 1-based part number. The URL
 * targets this API and carries an HMAC capability token, the local analogue of an
 * S3 signature; the client PUTs the bytes there without the bearer key.
 */
export async function POST(req: Request, ctx: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await ctx.params;
  if (!ID.test(fileId)) return apiError("invalid_file_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  const blocked = apiMaintenanceBlocked("POST /api/v1/experimental/files/{file_id}/parts");
  if (blocked) return blocked;
  if (!hasScope(identity.scopes, "tasks:write")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "upload"));
  if (limited) return limited;

  const body: unknown = await req.json().catch(() => null);
  const parsed = parsePartUrlsInput(body);
  if (!parsed.ok) return apiError(parsed.error, 400);

  const session = await prisma.uploadSession.findUnique({
    where: { id: fileId },
    select: { id: true, userId: true, status: true, partCount: true },
  });
  if (!session || session.userId !== identity.userId) return apiError("file_not_found", 404);
  // The contract repeats the upload handle in the path and the body; they must
  // be the same session or a client could mint URLs for another upload.
  if (parsed.value.uploadId !== session.id) return apiError("invalid_upload_id", 400);
  if (session.status === "completed") return apiError("upload_completed", 409);
  if (session.status !== "pending" && session.status !== "uploading") {
    return apiError("upload_conflict", 409);
  }
  for (const partNumber of parsed.value.partNumbers) {
    if (partNumber > session.partCount) return apiError("invalid_part_numbers", 400);
  }

  const origin = publicUploadOrigin(req);
  if (!origin) return apiError("upload_unavailable", 503);
  const partUrls: Record<string, string> = {};
  for (const partNumber of parsed.value.partNumbers) {
    partUrls[String(partNumber)] = partUploadUrl(origin, session.id, partNumber, signUploadPartToken(session.id, partNumber));
  }
  return apiJson({ type: "upload_part_urls", part_urls: partUrls });
}
