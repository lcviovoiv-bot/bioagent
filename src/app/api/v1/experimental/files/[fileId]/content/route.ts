import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { apiError, apiRateLimited, authenticateApiKey } from "@/lib/api-keys/auth";
import { hasScope } from "@/lib/api-keys/key";
import { publicApiLimiter } from "@/lib/api-keys/limit";
import { contentDisposition, figureMediaType, readOwnedBlob, safeBlobSegments } from "@/lib/file-download";

export const dynamic = "force-dynamic";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * WP7-b: `GET /experimental/files/{file_id}/content` (Download a file).
 *
 * Only files this deployment can actually serve are returned: a `ProjectFile`
 * that belongs to the caller's project and whose bytes are registered under the
 * caller's blob root. DatasetObject rows are registered external paths
 * (hpc://, s3://) with no local bytes, so they are 404 here rather than
 * redirecting to a URL the API cannot sign.
 *
 * The response is the raw file (JSON or octet-stream), not an envelope.
 */
export async function GET(req: Request, ctx: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await ctx.params;
  if (!ID.test(fileId)) return apiError("invalid_file_id", 400);
  const identity = await authenticateApiKey(req);
  if (identity instanceof Response) return identity;
  if (!hasScope(identity.scopes, "tasks:read")) return apiError("insufficient_scope", 403);
  const limited = apiRateLimited(publicApiLimiter(identity.keyId, "download"));
  if (limited) return limited;

  const file = await prisma.projectFile.findFirst({
    where: { id: fileId, project: { userId: identity.userId } },
    select: { id: true, name: true, mime: true, relPath: true },
  });
  if (!file) return apiError("file_not_found", 404);

  const segments = safeBlobSegments(file.relPath);
  if (!segments) return apiError("file_not_found", 404);
  const bytes = await readOwnedBlob({ userId: identity.userId, segments });
  if (!bytes) return apiError("file_not_found", 404);

  // Contract allows application/json or application/octet-stream; stored MIME
  // wins, then the filename-based table, then octet-stream.
  const type = file.mime && file.mime !== "application/octet-stream" ? file.mime : figureMediaType(file.name);
  const body = bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : Uint8Array.from(bytes);
  return new NextResponse(body, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": contentDisposition(file.name),
      "Cache-Control": "private, no-store",
    },
  });
}
