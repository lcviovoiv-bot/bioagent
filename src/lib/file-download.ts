/**
 * Shared registered-blob download boundary.
 *
 * Both the product download route (`/api/files/[...path]`) and the public API
 * (`GET /api/v1/experimental/files/{file_id}/content`) serve bytes from `blobs/`.
 * The ownership lookup stays with each caller (session cookie vs bearer key), but
 * the filesystem boundary is exactly this: every component is checked against
 * symlinks/junctions, the resolved path must stay inside the owner's root, and the
 * final open uses `O_NOFOLLOW` so a link swapped in after validation is refused.
 *
 * This is not atomic against directory replacement and cannot detect hard links
 * to files elsewhere in the filesystem; the registration row is the authority.
 */
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { blobPath, blobRoot } from "@/lib/files";

export function figureMediaType(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".tsv") || lower.endsWith(".txt")) return "text/plain";
  return "application/octet-stream";
}

/** Split a stored relative path into blob components, rejecting unsafe segments. */
export function safeBlobSegments(relPath: string): string[] | null {
  if (typeof relPath !== "string" || !relPath.trim()) return null;
  const segments = relPath.split(/[\\/]+/);
  if (segments.some((segment) => !segment || segment === "." || segment === ".." || /[/\\:\u0000-\u001f\u007f]/.test(segment))) {
    return null;
  }
  return segments;
}

function inside(root: string, target: string): boolean {
  const within = relative(root, target);
  return Boolean(within) && !isAbsolute(within) && within !== ".." && !within.startsWith(`..${sep}`);
}

/**
 * Read one owner's blob after validating every path component. Returns null
 * (never throws) when any check fails, so callers answer 404 without disclosing
 * which check refused.
 */
export async function readOwnedBlob(input: { userId: string; segments: string[] }): Promise<Buffer | null> {
  const { userId, segments } = input;
  if (!segments.length || segments[0] !== userId) return null;
  try {
    const rootInfo = await lstat(blobRoot());
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) return null;
    for (let i = 1; i <= segments.length; i++) {
      const info = await lstat(blobPath(segments.slice(0, i)));
      if (info.isSymbolicLink() || (i === segments.length ? !info.isFile() : !info.isDirectory())) return null;
    }
    const root = await realpath(blobRoot());
    const userRoot = await realpath(blobPath([userId]));
    if (!inside(root, userRoot)) return null;
    const filePath = await realpath(blobPath(segments));
    if (!inside(userRoot, filePath)) return null;
    const handle = await open(
      blobPath(segments),
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
    );
    try {
      if (!(await handle.stat()).isFile()) return null;
      return await handle.readFile();
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/** Safe `Content-Disposition` for a download (quotes and controls removed). */
export function contentDisposition(filename: string, inline = false): string {
  // ASCII fallback for old clients plus RFC 5987 `filename*` so a Chinese file
  // name survives instead of turning into `___`. Same shape the artifact route
  // already used; both now share this implementation.
  const safe = Array.from(
    (filename || "file")
      .toWellFormed()
      .replace(/[\u0000-\u001f\u007f"\\/]/g, "_")
      .replace(/[. ]+$/g, ""),
  ).slice(0, 180).join("") || "file";
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_");
  const encoded = encodeURIComponent(safe).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
