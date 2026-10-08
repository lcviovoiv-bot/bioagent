import { isServerRealPipeline } from "@/lib/pipelines/real-ids";
import { createHash } from "crypto";
import { mkdir, writeFile, readFile } from "fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "path";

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

export function assertInside(root: string, target: string) {
  const base = resolve(root);
  const full = isAbsolute(target) ? resolve(target) : resolve(base, target);
  const prefix = base.endsWith(sep) ? base : base + sep;
  if (full !== base && !full.startsWith(prefix)) {
    throw new Error(`path escape: ${target}`);
  }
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

export type InputKind = "counts" | "metadata" | "table" | "input" | "fastq";

export function isFastqFilename(filename: string) {
  return /\.(fastq|fq)(\.gz)?$/i.test(filename);
}

export function inferInputKind(filename: string): InputKind {
  const n = filename.toLowerCase();
  if (isFastqFilename(n)) return "fastq";
  if (/(meta|sample)/.test(n) && !isFastqFilename(n)) return "metadata";
  if (/(deg|volcano|padj|log2)/.test(n)) return "table";
  if (/count/.test(n)) return "counts";
  if (n.endsWith(".tsv") || n.endsWith(".csv")) return "table";
  return "input";
}

/** Destination name inside job `in/` or null if the file should not be staged. */
export function stageFileName(kind: string, filename: string, pipelineId: string): string | null {
  const inferred = (kind === "input" || kind === "fastq" ? inferInputKind(filename) : kind) as string;
  if (pipelineId === "biogenius-v1") {
    return filename.replace(/[^a-zA-Z0-9._-]+/g, "_") || "input.bin";
  }
  if (pipelineId === "bulk-rnaseq-fastq-v1") {
    if (inferred === "fastq" || isFastqFilename(filename)) {
      return filename.replace(/[^a-zA-Z0-9._-]+/g, "_") || "reads.fastq";
    }
    if (inferred === "metadata") return "metadata.tsv";
    return null;
  }
  if (inferred === "fastq") return null;
  if (inferred === "metadata") return "metadata.tsv";
  if (pipelineId === "plot-agent-v1") {
    if (inferred === "table" || inferred === "counts" || /\.(tsv|csv)$/i.test(filename)) return "table.tsv";
    return null;
  }
  // Bulk RNA-Seq: only real count matrices, never DEG tables.
  if (inferred === "counts") return "counts.tsv";
  if (isServerRealPipeline(pipelineId)) {
    const safe = filename.replace(/[^a-zA-Z0-9._-]+/g, "_");
    if (!safe || safe === "." || safe === "..") return null;
    return safe;
  }
  return null;
}
