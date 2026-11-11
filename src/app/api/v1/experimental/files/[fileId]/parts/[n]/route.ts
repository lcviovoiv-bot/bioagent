import { prisma } from "@/lib/db";
import { apiError, apiJson } from "@/lib/api-keys/auth";
import {
  partBlobPath,
  partEtag,
  partIndexFromContract,
  parsePartNumberParam,
  publicUploadFailure,
  verifyUploadPartToken,
} from "@/lib/api-keys/uploads";
import { readBodyBuffer, putUploadPart, UploadError, validateUploadPartSession } from "@/lib/uploads/session";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Upload plane for one presigned-style part URL (WP7-b).
 *
 * This is not one of the 24 public operations: it is the target of the URL that
 * `POST /experimental/files/{file_id}/parts` mints, equivalent to the S3 PUT in
 * the captured contract. Authorisation is the HMAC capability token in the query
 * string, not a bearer key, so a presigned URL works with a plain PUT.
 */
export async function PUT(req: Request, ctx: { params: Promise<{ fileId: string; n: string }> }) {
  const { fileId, n } = await ctx.params;
  if (!ID.test(fileId)) return apiError("invalid_file_id", 400);
  const partNumber = parsePartNumberParam(n);
  const index = partNumber === null ? null : partIndexFromContract(partNumber);
  if (partNumber === null || index === null) return apiError("invalid_part_number", 400);

  const token = new URL(req.url).searchParams.get("token");
  if (!verifyUploadPartToken(fileId, partNumber, token)) return apiError("invalid_upload_token", 401);

  try {
    const session = await prisma.uploadSession.findUnique({ where: { id: fileId } });
    // The capability check above already binds this URL to the session id; the
    // engine re-validates ownership, status, method and index against the row.
    validateUploadPartSession(session, session?.userId ?? "", index);
    const partSize = session.partSize;
    const body = await readBodyBuffer(req, partSize);
    const result = await putUploadPart({ userId: session.userId, uploadId: session.id, partNumber: index, body });
    // The etag is the local analogue of S3's part ETag: the client echoes it in
    // the finalize call, which re-hashes the stored bytes to verify it.
    const etag = await partEtag(partBlobPath(session, index));
    return apiJson(
      { upload_id: session.id, part_number: partNumber, etag, received: result.received.length },
      200,
      { ETag: `"${etag}"` },
    );
  } catch (error) {
    const failure = publicUploadFailure(error);
    if (failure) return apiError(failure.code, failure.status);
    throw error;
  }
}
