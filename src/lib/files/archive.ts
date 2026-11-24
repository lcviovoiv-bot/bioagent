import JSZip from "jszip";
import { lstat, realpath, readFile } from "node:fs/promises";
import { isAbsolute, relative, sep } from "node:path";
import { prisma } from "@/lib/db";
import { blobPath, blobRoot } from "@/lib/files";

export const ARCHIVE_MAX_FILES = 200;
export const ARCHIVE_MAX_BYTES = 256 * 1024 * 1024;

export type FilesArchiveCode =
  | "bad_request"
  | "too_many"
  | "too_large"
  | "not_found"
  | "storage_unavailable";

export class FilesArchiveError extends Error {
  constructor(public code: FilesArchiveCode) {
    super(code);
  }
}

const UNSAFE_SEGMENT = /[\/\\:\u0000-\u001f\u007f]/;

/** Normalize and bound the caller-supplied relative paths (no user id prefix). */
export function parseArchivePaths(input: unknown): string[] {
  if (!Array.isArray(input) || input.length === 0) throw new FilesArchiveError("bad_request");
  if (input.length > ARCHIVE_MAX_FILES) throw new FilesArchiveError("too_many");
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const raw of input) {
    if (typeof raw !== "string" || raw.length > 1024) throw new FilesArchiveError("bad_request");
    const normalized = raw.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!normalized.trim()) throw new FilesArchiveError("bad_request");
    const segments = normalized.split("/");
    if (segments.some((segment) => !segment || segment === "." || segment === ".." || UNSAFE_SEGMENT.test(segment))) {
      throw new FilesArchiveError("bad_request");
    }
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    paths.push(normalized);
  }
  if (paths.length === 0) throw new FilesArchiveError("bad_request");
  return paths;
}

/**
 * Accept both path shapes callers actually send.
 *
 * `ProjectFile.relPath` is stored *with* the owner prefix (`<user>/<project>/out/…`),
 * and every UI call site passes that value straight through, while this module
 * documents paths as "relative to the user's blob root" (no prefix). Prepending
 * `${userId}/` to an already-prefixed path produced `<user>/<user>/…`, matched no
 * row, and every "全部打包下载" answered 404 — which the dock showed as
 * 「ZIP 下载失败，请重试。」 for 1, 2 and 2 files alike.
 *
 * Stripping is not an ownership check: a path carrying another user's id simply
 * fails the `project.userId` lookup below.
 */
export function stripUserPrefix(userId: string, relPath: string): string {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!userId) return normalized;
  if (normalized === userId) return "";
  return normalized.startsWith(`${userId}/`) ? normalized.slice(userId.length + 1) : normalized;
}

async function readOwnedFile(userId: string, relPath: string, root: string) {
  // ProjectFile.relPath is recorded with '/' by uploads and with the native
  // separator by job output indexing. Both candidates include the user id.
  const candidates = [...new Set([`${userId}/${relPath}`, `${userId}\\${relPath.replace(/\//g, "\\")}`])];
  const registered = await prisma.projectFile.findFirst({
    where: { relPath: { in: candidates }, project: { userId } },
    select: { id: true },
  });
  if (!registered) throw new FilesArchiveError("not_found");

  const parts = [userId, ...relPath.split("/")];
  const rootInfo = await lstat(root);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new FilesArchiveError("storage_unavailable");

  let size = 0;
  try {
    for (let i = 1; i <= parts.length; i += 1) {
      const info = await lstat(blobPath(parts.slice(0, i)));
      if (info.isSymbolicLink()) throw new FilesArchiveError("not_found");
      if (i === parts.length) {
        if (!info.isFile()) throw new FilesArchiveError("not_found");
        size = info.size;
      } else if (!info.isDirectory()) {
        throw new FilesArchiveError("not_found");
      }
    }
  } catch (error) {
    // A row can outlive its blob (a deleted task, a pruned release). That is a
    // per-file condition, not a broken store: report not_found so the archive
    // can drop this entry and keep the rest.
    if (error instanceof FilesArchiveError) throw error;
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT" || code === "ENOTDIR") throw new FilesArchiveError("not_found");
    throw new FilesArchiveError("storage_unavailable");
  }

  const userRoot = await realpath(blobPath([userId]));
  const withinUser = relative(userRoot, await realpath(blobPath(parts)));
  if (!withinUser || isAbsolute(withinUser) || withinUser === ".." || withinUser.startsWith(`..${sep}`)) {
    throw new FilesArchiveError("not_found");
  }

  return { bytes: await readFile(blobPath(parts)), size };
}

/**
 * Reproducible archives. JSZip stamps each entry with the current time when
 * `date` is omitted, so refreshing and downloading again produced a different
 * byte stream for the same file set (the diff was 8 bytes of DOS timestamp).
 * A fixed epoch keeps repeated downloads byte-identical, which is what the
 * acceptance check "download the same result twice" actually wants.
 */
const ARCHIVE_ENTRY_DATE = new Date(Date.UTC(1980, 0, 2, 0, 0, 0));

/** Build a ZIP of owned project files. Never reads outside the caller's blob root. */
export async function buildFilesArchive(userId: string, relPaths: string[]) {
  const root = await realpath(blobRoot());
  const zip = new JSZip();
  const seen = new Set<string>();
  /** Directories JSZip would otherwise auto-create with the current time. */
  const madeDirs = new Set<string>();
  const ensureDirs = (relPath: string) => {
    const parts = relPath.split("/");
    for (let i = 1; i < parts.length; i += 1) {
      const dir = parts.slice(0, i).join("/");
      if (madeDirs.has(dir)) continue;
      madeDirs.add(dir);
      zip.file(`${dir}/`, null, { date: ARCHIVE_ENTRY_DATE, createFolders: false, dir: true });
    }
  };
  const skipped: string[] = [];
  let packed = 0;
  let total = 0;
  for (const raw of relPaths) {
    const relPath = stripUserPrefix(userId, raw);
    // Both shapes of the same file must not become two entries.
    if (!relPath || seen.has(relPath)) continue;
    seen.add(relPath);
    let entry: { bytes: Buffer; size: number };
    try {
      entry = await readOwnedFile(userId, relPath, root);
    } catch (error) {
      // One stale row must not fail the whole download: a task whose result
      // file was deleted still deserves the rest. A broken blob root is not
      // per-file, so that still aborts below.
      if (error instanceof FilesArchiveError && error.code === "not_found") {
        skipped.push(raw);
        continue;
      }
      throw error;
    }
    total += entry.size;
    if (total > ARCHIVE_MAX_BYTES) throw new FilesArchiveError("too_large");
    ensureDirs(relPath);
    zip.file(relPath, entry.bytes, { date: ARCHIVE_ENTRY_DATE, createFolders: false });
    packed += 1;
  }
  if (packed === 0) throw new FilesArchiveError("not_found");
  const bytes = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  return { zipBytes: new Uint8Array(bytes), count: packed, skipped };
}
