/**
 * Identity for project files that share a bare name.
 *
 * Job outputs keep the filename from the work directory (`results/deg.tsv`),
 * so two jobs can both produce `results/demo-note.txt`. The stable key is
 * `relPath` (it already contains the job id). Bare-name dedupe hides one of
 * them and makes the survivor look like it belongs to the wrong job.
 */

const DEG_NAME_RE = /(?:^|[^a-z0-9])(?:deg|de_results|volcano|diffexp)(?:[^a-z0-9]|$)/i;
const JOB_IN_PATH_RE = /(?:^|\/)(job_[A-Za-z0-9]+)(?:\/|$)/i;
const MENTION_JOB_RE = /job_[A-Za-z0-9]+/gi;
const MENTION_FILE_RE =
  /(?:[\w.-]+\/)*[\w.-]+\.(?:tsv|csv|txt|xlsx|xls|fastq\.gz|fq\.gz|fastq|fq|bam|pdf|docx|pptx|md)/gi;

export function basenameOf(name: string): string {
  const norm = name.replace(/\\/g, "/");
  const slash = norm.lastIndexOf("/");
  return slash >= 0 ? norm.slice(slash + 1) : norm;
}

export function folderOf(name: string): string {
  const norm = name.replace(/\\/g, "/");
  const slash = norm.lastIndexOf("/");
  return slash >= 0 ? norm.slice(0, slash) : "";
}

/** DEG / volcano tables the plot agent should prefer over intermediate TSVs. */
export function isDegLikeName(name: string): boolean {
  return DEG_NAME_RE.test(name.replace(/\\/g, "/"));
}

/** Bookkeeping tables a volcano plan must not auto-bind (`results/analysis_steps.tsv`). */
export function isIntermediateTableName(name: string): boolean {
  const base = basenameOf(name).toLowerCase();
  return base.startsWith("analysis_steps.") || base === "manifest.tsv" || base === "figure_index.md";
}

export function jobIdFromRelPath(relPath: string): string | null {
  const match = relPath.replace(/\\/g, "/").match(JOB_IN_PATH_RE);
  return match?.[1] ?? null;
}

export function formatFileIdentity(file: { name: string; relPath: string }): string {
  const job = jobIdFromRelPath(file.relPath);
  const folder = folderOf(file.name);
  const parts = [file.name];
  if (job) parts.push(`job=${job}`);
  if (folder) parts.push(`folder=${folder}`);
  if (!job) parts.push(`path=${file.relPath}`);
  return parts.join(" | ");
}

export type FileMentions = { jobIds: string[]; paths: string[] };

/** Filenames and job ids written in a user message, e.g. `deg.tsv` or `job_526d6fb53629`. */
export function fileMentions(text: string): FileMentions {
  const jobIds = [...new Set(text.match(MENTION_JOB_RE) || [])];
  const paths = [...new Set(text.match(MENTION_FILE_RE) || [])];
  return { jobIds, paths };
}

export function matchesFileMention(
  file: { name: string; relPath: string },
  mentions: FileMentions,
): boolean {
  if (!mentions.jobIds.length && !mentions.paths.length) return false;
  const rel = file.relPath.replace(/\\/g, "/").toLowerCase();
  const name = file.name.replace(/\\/g, "/").toLowerCase();
  const base = basenameOf(name);
  const job = (jobIdFromRelPath(file.relPath) || "").toLowerCase();
  const jobs = mentions.jobIds.map((id) => id.toLowerCase());
  const paths = mentions.paths.map((path) => path.replace(/\\/g, "/").toLowerCase());
  const jobOk = !jobs.length || jobs.some((id) => job === id || rel.includes(`/${id}/`) || rel.includes(id));
  const pathOk =
    !paths.length ||
    paths.some((path) => {
      const pathBase = basenameOf(path);
      return name === path || base === path || base === pathBase || name.endsWith(`/${path}`) || rel.endsWith(`/${path}`) || rel.endsWith(path);
    });
  return jobOk && pathOk;
}

export function dedupeByRelPath<T extends { relPath: string; createdAt?: Date }>(files: T[]): T[] {
  const byPath = new Map<string, T>();
  for (const file of files) {
    const key = file.relPath;
    const prev = byPath.get(key);
    if (!prev) {
      byPath.set(key, file);
      continue;
    }
    const prevAt = prev.createdAt?.getTime() ?? 0;
    const nextAt = file.createdAt?.getTime() ?? 0;
    if (nextAt >= prevAt) byPath.set(key, file);
  }
  return [...byPath.values()];
}

export function dedupeById<T extends { id: string }>(files: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const file of files) {
    if (seen.has(file.id)) continue;
    seen.add(file.id);
    out.push(file);
  }
  return out;
}
