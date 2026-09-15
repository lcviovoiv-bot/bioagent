import { createHash } from "crypto";
import { mkdir, writeFile, readFile } from "fs/promises";
import { dirname, join, resolve, sep } from "path";

export function blobRoot() {
  return resolve(process.cwd(), "blobs");
}

export function blobPath(parts: string[]) {
  const root = blobRoot();
  const full = resolve(root, ...parts);
  const prefix = root.endsWith(sep) ? root : root + sep;
  if (full !== root && !full.startsWith(prefix)) throw new Error("invalid path");
  return full;
}

export async function writeBlob(relParts: string[], data: Buffer | string) {
  const full = blobPath(relParts);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, data);
  return full;
}

export async function readBlob(relParts: string[]) {
  return readFile(blobPath(relParts));
}

export function sha256(buf: Buffer) {
  return createHash("sha256").update(buf).digest("hex");
}

export function jobWorkDir(userId: string, projectId: string, jobId: string) {
  return blobPath([userId, projectId, jobId]);
}

export function relJobPath(userId: string, projectId: string, jobId: string, ...rest: string[]) {
  return join(userId, projectId, jobId, ...rest);
}
