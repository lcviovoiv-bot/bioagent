/**
 * Public API v1 uploads (WP7-b).
 *
 * The captured contract describes one upload flow for both small and large files:
 * `POST /experimental/files` starts an intent, `POST /experimental/files/{id}/parts`
 * returns part URLs, and `POST /experimental/files/{id}/finalize` completes it.
 * Upstream mints S3 presigned URLs. This deployment has no object store, so the
 * URLs point back at this API and are authorised by a short-lived HMAC capability
 * in the query string (the equivalent of a presigned URL signature).
 *
 * The chunked upload engine under `src/lib/uploads/` is reused verbatim for the
 * byte plane: `putUploadPart` enforces immutable parts and
 * `completeUploadSession` assembles, hashes, dedupes and registers the final
 * `ProjectFile`.
 *
 * Session/part conventions:
 * - `file_id` and `upload_id` are the same opaque `upl_…` handle until finalize;
 * - the contract's `part_numbers` are 1-based (like S3), the upload engine is
 *   0-based, so the boundary converts and never exposes a negative index;
 * - every intent is `upload_type: "multipart"` with 1..N parts. A one-part intent
 *   is how a small "single" upload is expressed without a presigned POST form.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { extname } from "node:path";
import { prisma } from "@/lib/db";
import { blobPath } from "@/lib/files";
import { newId } from "@/lib/ids";
import { enforceUploadCap, UploadError } from "@/lib/uploads/session";
import { ABSOLUTE_MAX_BYTES, OK_UPLOAD_EXTS, PART_SIZE_CHUNKED } from "@/lib/uploads/strategy";

export const PUBLIC_UPLOAD_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const MAX_PUBLIC_FILENAME_LENGTH = 255;
export const MAX_PUBLIC_PART_URLS = 1000;
export const MAX_UPLOAD_SECRET_LENGTH = 256;

export type CreateFileInput = {
  projectId: string;
  filename: string;
  sizeBytes: number;
  mimeType: string | null;
};

export type PartUrlsInput = { uploadId: string; partNumbers: number[] };

export type CompletedPartInput = { partNumber: number; etag: string };

export type FinalizeUploadInput = { uploadId: string | null; parts: CompletedPartInput[] | null };

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

const ID = PUBLIC_UPLOAD_ID;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function unknownField(body: Record<string, unknown>, allowed: readonly string[]): string | null {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) return key;
  }
  return null;
}

export function validPublicFilename(filename: unknown): filename is string {
  if (typeof filename !== "string") return false;
  const value = filename.trim();
  if (!value || value.length > MAX_PUBLIC_FILENAME_LENGTH) return false;
  // No control characters and no path material: the name is metadata, never a path.
  return !/[\u0000-\u001f\u007f/\\]/.test(value) && value !== "." && value !== "..";
}

export function validMimeType(mime: unknown): mime is string | null {
  if (mime === undefined || mime === null) return true;
  return typeof mime === "string" && mime.length <= 255 && !/[\u0000-\u001f\u007f]/.test(mime);
}

/**
 * `CreateFileRequest`: `{project_id, filename, size_bytes, mime_type?}` with
 * `additionalProperties: false`. Size is a positive safe integer; the deployment
 * cap is applied by {@link createPublicUploadIntent}.
 */
export function parseCreateFileInput(input: unknown): Validation<CreateFileInput> {
  if (!isRecord(input)) return { ok: false, error: "invalid_request_body" };
  const extra = unknownField(input, ["project_id", "filename", "size_bytes", "mime_type"]);
  if (extra) return { ok: false, error: "unknown_field" };
  const projectId = input.project_id;
  if (typeof projectId !== "string" || !ID.test(projectId)) return { ok: false, error: "invalid_project_id" };
  if (!validPublicFilename(input.filename)) return { ok: false, error: "invalid_filename" };
  const sizeBytes = input.size_bytes;
  if (typeof sizeBytes !== "number" || !Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    return { ok: false, error: "invalid_size_bytes" };
  }
  if (!validMimeType(input.mime_type)) return { ok: false, error: "invalid_mime_type" };
  return {
    ok: true,
    value: { projectId, filename: input.filename.trim(), sizeBytes, mimeType: (input.mime_type as string | null | undefined) ?? null },
  };
}

/** `PartUrlsRequest`: `{upload_id, part_numbers:[1-based integers]}`. */
export function parsePartUrlsInput(input: unknown): Validation<PartUrlsInput> {
  if (!isRecord(input)) return { ok: false, error: "invalid_request_body" };
  const extra = unknownField(input, ["upload_id", "part_numbers"]);
  if (extra) return { ok: false, error: "unknown_field" };
  const uploadId = input.upload_id;
  if (typeof uploadId !== "string" || !ID.test(uploadId)) return { ok: false, error: "invalid_upload_id" };
  const raw = input.part_numbers;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_PUBLIC_PART_URLS) {
    return { ok: false, error: "invalid_part_numbers" };
  }
  const partNumbers: number[] = [];
  for (const value of raw) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_PUBLIC_PART_URLS) {
      return { ok: false, error: "invalid_part_numbers" };
    }
    partNumbers.push(value);
  }
  return { ok: true, value: { uploadId, partNumbers: [...new Set(partNumbers)].sort((a, b) => a - b) } };
}

/** `FinalizeUploadRequest`: optional; omit both fields for a one-part upload. */
export function parseFinalizeInput(input: unknown): Validation<FinalizeUploadInput> {
  if (input === undefined || input === null) return { ok: true, value: { uploadId: null, parts: null } };
  if (!isRecord(input)) return { ok: false, error: "invalid_request_body" };
  const extra = unknownField(input, ["upload_id", "parts"]);
  if (extra) return { ok: false, error: "unknown_field" };
  const rawUploadId = input.upload_id;
  if (rawUploadId !== undefined && rawUploadId !== null && (typeof rawUploadId !== "string" || rawUploadId.length > 200)) {
    return { ok: false, error: "invalid_upload_id" };
  }
  const rawParts = input.parts;
  if (rawParts === undefined || rawParts === null) {
    return { ok: true, value: { uploadId: (rawUploadId as string | null | undefined) ?? null, parts: null } };
  }
  if (!Array.isArray(rawParts) || rawParts.length < 1 || rawParts.length > MAX_PUBLIC_PART_URLS) {
    return { ok: false, error: "invalid_parts" };
  }
  const parts: CompletedPartInput[] = [];
  for (const item of rawParts) {
    if (!isRecord(item)) return { ok: false, error: "invalid_parts" };
    const extraPart = unknownField(item, ["part_number", "etag"]);
    if (extraPart) return { ok: false, error: "unknown_field" };
    const partNumber = item.part_number;
    const etag = item.etag;
    if (typeof partNumber !== "number" || !Number.isInteger(partNumber) || partNumber < 1) {
      return { ok: false, error: "invalid_parts" };
    }
    if (typeof etag !== "string" || !etag.trim() || etag.length > 256) return { ok: false, error: "invalid_parts" };
    parts.push({ partNumber, etag: etag.trim() });
  }
  return { ok: true, value: { uploadId: (rawUploadId as string | null | undefined) ?? null, parts } };
}

/** Contract part numbers are 1-based; the upload engine is 0-based. */
export function partIndexFromContract(partNumber: number): number | null {
  return Number.isInteger(partNumber) && partNumber >= 1 ? partNumber - 1 : null;
}

export function parsePartNumberParam(raw: string): number | null {
  if (!/^\d{1,6}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= 1 ? value : null;
}

function publicUploadExtAllowed(filename: string): boolean {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".fastq.gz") || lower.endsWith(".fq.gz")) return true;
  const ext = extname(filename).toLowerCase();
  return !ext || OK_UPLOAD_EXTS.has(ext);
}

/**
 * Part size for a public intent: a file up to 8 MiB is one part, anything larger
 * is split into 8 MiB parts. The deployment's configured cap (default 50 MiB)
 * bounds `part_count` well below the API's 1..1000 part list.
 */
export function publicPartSize(sizeBytes: number): number {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) throw new UploadError("invalid_size_bytes", 400);
  return sizeBytes <= PART_SIZE_CHUNKED ? sizeBytes : PART_SIZE_CHUNKED;
}

export type PublicUploadIntent = {
  type: "upload_intent";
  file_id: string;
  project_id: string;
  path: string | null;
  upload_type: "single" | "multipart";
  upload_url: string | null;
  fields: Record<string, string>;
  upload_id: string | null;
  part_size_bytes: number | null;
  part_count: number | null;
  expires_at: string | null;
  filename: string;
  size_bytes: number;
  mime_type: string | null;
};

/** Project an upload session onto the contract's `UploadIntent`. */
export function uploadIntentView(session: {
  id: string;
  projectId: string;
  relPath: string;
  name: string;
  sizeBytes: bigint | number;
  mime: string;
  partSize: number;
  partCount: number;
}): PublicUploadIntent {
  return {
    type: "upload_intent",
    file_id: session.id,
    project_id: session.projectId,
    path: session.relPath || null,
    upload_type: "multipart",
    upload_url: null,
    fields: {},
    upload_id: session.id,
    part_size_bytes: session.partSize,
    part_count: session.partCount,
    // The deployment stores uploads locally with no object-store expiry; a
    // session stays valid until it is completed.
    expires_at: null,
    filename: session.name,
    size_bytes: typeof session.sizeBytes === "bigint" ? Number(session.sizeBytes) : session.sizeBytes,
    mime_type: session.mime || null,
  };
}

/**
 * Create the local chunked session backing a public upload intent. Reuses the
 * product upload cap (fail-closed) and the chunked byte plane.
 */
export async function createPublicUploadIntent(input: {
  userId: string;
  projectId: string;
  filename: string;
  sizeBytes: number;
  mimeType: string | null;
}): Promise<PublicUploadIntent> {
  const { sizeBytes } = input;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) throw new UploadError("invalid_size_bytes", 400);
  enforceUploadCap(sizeBytes);
  if (sizeBytes > ABSOLUTE_MAX_BYTES) throw new UploadError("file_too_large", 413);
  if (!publicUploadExtAllowed(input.filename)) throw new UploadError("unsupported_file_type", 400);

  const partSize = publicPartSize(sizeBytes);
  const partCount = Math.ceil(sizeBytes / partSize);
  const id = newId("upl");
  const stagingRel = `${input.userId}/${input.projectId}/staging/${id}`;
  await mkdir(blobPath([input.userId, input.projectId, "staging", id, "parts"]), { recursive: true });

  const session = await prisma.uploadSession.create({
    data: {
      id,
      userId: input.userId,
      projectId: input.projectId,
      name: input.filename,
      mime: input.mimeType || "application/octet-stream",
      sizeBytes: BigInt(sizeBytes),
      method: "chunked",
      partSize,
      partCount,
      status: "pending",
      relPath: stagingRel,
    },
    select: { id: true, projectId: true, relPath: true, name: true, sizeBytes: true, mime: true, partSize: true, partCount: true },
  });
  return uploadIntentView(session);
}

/** Where the upload engine stores one part. */
export function partBlobPath(session: { userId: string; projectId: string; id: string }, index: number): string {
  return blobPath([session.userId, session.projectId, "staging", session.id, "parts", String(index)]);
}

/**
 * ETag of a stored part: SHA-256 of its bytes, the local analogue of S3's
 * MD5-style ETag. Returned in the part PUT response and checked at finalize.
 */
export async function partEtag(partPath: string): Promise<string> {
  return createHash("sha256").update(await readFile(partPath)).digest("hex");
}

function normalizeEtag(value: string): string {
  return value.replace(/^"+|"+$/g, "").trim().toLowerCase();
}

/**
 * Validate a finalize request's completed-part list against what was actually
 * received. Every part must be listed (S3 multipart completion has the same
 * requirement) and each ETag must match the stored bytes.
 */
export async function verifyCompletedParts(
  session: { userId: string; projectId: string; id: string; partCount: number },
  parts: CompletedPartInput[],
): Promise<void> {
  if (parts.length !== session.partCount) throw new UploadError("upload_incomplete", 400);
  const seen = new Set<number>();
  for (const part of parts) {
    const index = partIndexFromContract(part.partNumber);
    if (index === null || index >= session.partCount) throw new UploadError("invalid_parts", 400);
    if (seen.has(index)) throw new UploadError("invalid_parts", 400);
    seen.add(index);
    let actual: string;
    try {
      actual = await partEtag(partBlobPath(session, index));
    } catch {
      throw new UploadError("upload_incomplete", 400);
    }
    if (normalizeEtag(part.etag) !== actual) throw new UploadError("invalid_part_etag", 400);
  }
  if (seen.size !== session.partCount) throw new UploadError("upload_incomplete", 400);
}

/**
 * Stable error code for an `UploadError`, mapped inside the documented status
 * set (400/404/409/429/5xx). The product's 413 cap refusal becomes the
 * documented 400 `file_too_large`; unknown failures are 503 (never a silent 200).
 */
export function publicUploadFailure(error: unknown): { code: string; status: number } | null {
  if (!(error instanceof UploadError)) return null;
  if (error.status === 404) return { code: "file_not_found", status: 404 };
  if (error.status === 409) return { code: "upload_conflict", status: 409 };
  if (error.status >= 500) return { code: "upload_unavailable", status: 503 };
  const message = error.message;
  if (message === "file_too_large" || error.status === 413) return { code: "file_too_large", status: 400 };
  if (message === "unsupported_file_type") return { code: "unsupported_file_type", status: 400 };
  if (message === "invalid_size_bytes") return { code: "invalid_size_bytes", status: 400 };
  if (message === "upload_incomplete") return { code: "upload_incomplete", status: 400 };
  if (message === "invalid_part_etag") return { code: "invalid_part_etag", status: 400 };
  if (message === "invalid_parts") return { code: "invalid_parts", status: 400 };
  return { code: "invalid_upload_request", status: 400 };
}

const MAX_SECRET_BYTES = 128;
let processUploadSecret: string | null = null;

/**
 * Secret for the presigned-style part URL. Operators may pin it with
 * `BIOGENIUS_PUBLIC_API_UPLOAD_SECRET` (recommended for multi-instance / restarts);
 * otherwise a random per-process secret is used, so a token cannot outlive the
 * process that minted it.
 */
export function uploadPartUrlSecret(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.BIOGENIUS_PUBLIC_API_UPLOAD_SECRET?.trim();
  if (configured && configured.length >= 16 && configured.length <= MAX_UPLOAD_SECRET_LENGTH) return configured;
  if (!processUploadSecret) processUploadSecret = randomBytes(32).toString("hex");
  return processUploadSecret;
}

function partToken(sessionId: string, partNumber: number, secret: string): string {
  return createHmac("sha256", secret).update(`${sessionId}:${partNumber}`).digest("base64url");
}

export function signUploadPartToken(sessionId: string, partNumber: number, env: NodeJS.ProcessEnv = process.env): string {
  return partToken(sessionId, partNumber, uploadPartUrlSecret(env));
}

/** Constant-time check of the capability embedded in a part URL. */
export function verifyUploadPartToken(
  sessionId: string,
  partNumber: number,
  token: string | null,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (typeof token !== "string" || !token) return false;
  const expected = Buffer.from(partToken(sessionId, partNumber, uploadPartUrlSecret(env)), "utf8");
  const actual = Buffer.from(token, "utf8");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Absolute origin for minted part URLs: pinned public URL wins over the request. */
export function publicUploadOrigin(req: Request, env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.BIOGENIUS_PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (configured && /^https?:\/\/[^/\s]+$/i.test(configured)) return configured;
  try {
    return new URL(req.url).origin;
  } catch {
    return "";
  }
}

/** Presigned-style part URL. The token replaces the API key for the PUT itself. */
export function partUploadUrl(origin: string, fileId: string, partNumber: number, token: string): string {
  const base = `${origin}/api/v1/experimental/files/${encodeURIComponent(fileId)}/parts/${partNumber}`;
  return `${base}?token=${encodeURIComponent(token)}`;
}
