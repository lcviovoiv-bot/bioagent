import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { prisma } from "@/lib/db";

/** Read one owned upload through a bounded handle and verify the approved bytes. */
export async function readReviewedSequence(input: { userId: string; projectId: string; params: Record<string, unknown> }) {
  const ids = input.params.inputFileIds;
  if (!Array.isArray(ids) || ids.length !== 1 || typeof ids[0] !== "string") throw new Error("reviewed_input_requires_one_upload");
  const file = await prisma.projectFile.findFirst({ where: { id: ids[0], projectId: input.projectId, project: { userId: input.userId } } });
  if (!file || !/^[a-f0-9]{64}$/i.test(file.sha256) || file.size <= BigInt(0) || file.size > BigInt(1_100_000)) throw new Error("reviewed_input_invalid");
  const root = resolve(process.cwd(), "blobs");
  const storedRelative = file.relPath.replaceAll("\\", "/");
  if (isAbsolute(file.relPath) || storedRelative.split("/").some((part) => part === ".." || part === "." || !part)) throw new Error("reviewed_input_path_invalid");
  const path = resolve(root, storedRelative);
  const rel = relative(root, path);
  if (rel.startsWith(`..${sep}`) || rel === ".." || isAbsolute(rel)) throw new Error("reviewed_input_path_invalid");
  // Uploads are stored under their owner/project. Reject cross-scope DB rows.
  const ownerPrefix = `${input.userId}/${input.projectId}/`;
  if (!storedRelative.startsWith(ownerPrefix)) throw new Error("reviewed_input_scope_invalid");
  for (let current = path; ; current = dirname(current)) {
    const stat = await lstat(current);
    if (stat.isSymbolicLink()) throw new Error("reviewed_input_symlink");
    if (current === root) break;
  }
  // The lstat walk above already proves no path component is a symlink. Keep a
  // realpath escape check, but compare case-insensitively on Windows (realpath
  // normalises drive/case and resolves junctions, so a byte-equal comparison
  // would false-positive on a runner whose checkout lives behind a junction).
  const resolvedPath = await realpath(path);
  const resolvedRoot = await realpath(root);
  const insideRoot = resolvedPath === resolvedRoot
    || resolvedPath.toLowerCase().startsWith(resolvedRoot.toLowerCase() + sep);
  if (!insideRoot) throw new Error("reviewed_input_path_invalid");
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let bytes: Buffer;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || BigInt(stat.size) !== file.size) throw new Error("reviewed_input_size_changed");
    bytes = Buffer.alloc(Number(file.size) + 1);
    let count = 0;
    while (count < bytes.length) {
      const read = await handle.read(bytes, count, bytes.length - count, null);
      if (!read.bytesRead) break;
      count += read.bytesRead;
    }
    if (count !== Number(file.size)) throw new Error("reviewed_input_size_changed");
    bytes = bytes.subarray(0, count);
  } finally { await handle.close(); }
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash !== file.sha256.toLowerCase()) throw new Error("reviewed_input_hash_changed");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
  const lines = text.split(/\r?\n/);
  const fasta = lines[0]?.startsWith(">");
  if (fasta && lines.slice(1).some((line) => line.startsWith(">"))) throw new Error("reviewed_input_single_sequence_only");
  const sequence = (fasta ? lines.slice(1) : lines).join("").replace(/\s+/g, "").toUpperCase();
  if (!/^[ACGTRYSWKMBDHVN]{1,100000}$/.test(sequence)) throw new Error("reviewed_input_sequence_invalid");
  return { sequence, fileId: file.id, sha256: hash, sizeBytes: bytes.length };
}
