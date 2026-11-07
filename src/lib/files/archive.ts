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

  const userRoot = await realpath(blobPath([userId]));
  const withinUser = relative(userRoot, await realpath(blobPath(parts)));
  if (!withinUser || isAbsolute(withinUser) || withinUser === ".." || withinUser.startsWith(`..${sep}`)) {
    throw new FilesArchiveError("not_found");
  }

  return { bytes: await readFile(blobPath(parts)), size };
}

/** Build a ZIP of owned project files. Never reads outside the caller's blob root. */
export async function buildFilesArchive(userId: string, relPaths: string[]) {
  const root = await realpath(blobRoot());
  const zip = new JSZip();
  let total = 0;
  for (const relPath of relPaths) {
    const { bytes, size } = await readOwnedFile(userId, relPath, root);
    total += size;
    if (total > ARCHIVE_MAX_BYTES) throw new FilesArchiveError("too_large");
    zip.file(relPath, bytes);
  }
  const bytes = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  return { zipBytes: new Uint8Array(bytes), count: relPaths.length };
}
