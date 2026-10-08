import { prisma } from "@/lib/db";
import { isFastqFilename } from "@/lib/files";
import { fastqFileWhere } from "@/lib/uploads/project-files";
import { dedupeByRelPath } from "@/lib/uploads/file-identity";

/**
 * FASTQ inventory and pairing.
 *
 * Raw reads used to be invisible to the assistant: the data-QA pass only
 * profiled `.tsv/.csv/.txt`, so a user saying "我有两条 FASTQ，做全流程" got a
 * table report back and never heard about `bulk-rnaseq-fastq-v1`. These helpers
 * give the chat side a way to see raw reads and to count samples the way a
 * bench scientist does — one `_1/_2` pair is ONE sample, not two.
 */

export type FastqFile = { id: string; name: string; relPath: string; size: number };

/** Sample key for a read file: strip the mate suffix and the compression ext. */
export function fastqSampleKey(filename: string): string {
  const base = filename.replace(/\.(fastq|fq)(\.gz)?$/i, "");
  return base.replace(/[._-](R?[12])$/i, "").replace(/[._-]$/, "");
}

export function fastqMate(filename: string): "1" | "2" | "?" {
  const base = filename.replace(/\.(fastq|fq)(\.gz)?$/i, "");
  const m = base.match(/[._-](R?)([12])$/i);
  if (!m) return "?";
  return m[2] === "2" ? "2" : "1";
}

export type FastqPair = {
  sample: string;
  r1?: FastqFile;
  r2?: FastqFile;
  /** Paired-end when both mates are present; single-end otherwise. */
  paired: boolean;
};

/** Group read files by sample, mates first (`_1` then `_2`). */
export function pairFastqFiles(files: FastqFile[]): FastqPair[] {
  const bySample = new Map<string, FastqPair>();
  for (const f of files) {
    if (!isFastqFilename(f.name)) continue;
    const key = fastqSampleKey(f.name);
    const mate = fastqMate(f.name);
    let pair = bySample.get(key);
    if (!pair) {
      pair = { sample: key, paired: false };
      bySample.set(key, pair);
    }
    if (mate === "2") pair.r2 = f;
    else if (mate === "1") pair.r1 = f;
    else if (!pair.r1) pair.r1 = f;
  }
  for (const p of bySample.values()) p.paired = Boolean(p.r1 && p.r2);
  return [...bySample.values()].sort((a, b) => a.sample.localeCompare(b.sample));
}

/** One line per sample, e.g. `SRR390728 (双端: _1 + _2)`. */
export function fastqPairSummary(pairs: FastqPair[]): string[] {
  return pairs.map((p) => {
    const mates = p.paired ? `${p.r1?.name} + ${p.r2?.name}` : (p.r1?.name || p.r2?.name || p.sample);
    return `${p.sample}（${p.paired ? "双端" : "单端"}：${mates}）`;
  });
}

/** FASTQ files in a project, newest first. The cap applies after the FASTQ filter. */
export async function listProjectFastq(projectId: string, take = 50): Promise<FastqFile[]> {
  const files = await prisma.projectFile.findMany({
    where: fastqFileWhere(projectId),
    orderBy: { createdAt: "desc" },
    take,
  });
  return dedupeByRelPath(files)
    .filter((f) => f.kind === "fastq" || isFastqFilename(f.name))
    .slice(0, take)
    .map((f) => ({
      id: f.id,
      name: f.name,
      relPath: f.relPath,
      size: typeof f.size === "bigint" ? Number(f.size) : Number(f.size || 0),
    }));
}

/**
 * Sample count for billing: `_1/_2` collapses to one sample. Returns 0 when the
 * project holds no reads, so callers can fall back to the SKU default.
 */
export async function inferSampleCountFromFastq(projectId: string): Promise<number> {
  const files = await listProjectFastq(projectId);
  return pairFastqFiles(files).length;
}
