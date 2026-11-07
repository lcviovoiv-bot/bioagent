import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { stageFileName } from "@/lib/files";
import { collapseByStageName } from "@/lib/plan/input-binding";
import {
  dedupeById,
  dedupeByRelPath,
  fileMentions,
  formatFileIdentity,
  isDegLikeName,
  isIntermediateTableName,
  jobIdFromRelPath,
  matchesFileMention,
  type FileMentions,
} from "@/lib/uploads/file-identity";

/**
 * Project-wide file lookup.
 *
 * Callers used to `take` the newest 20–60 `ProjectFile` rows and then dedupe
 * by bare filename. A project with hundreds of job outputs dropped the real
 * DEG table (it was the oldest row) and merged `results/demo-note.txt` from
 * unrelated jobs. Filters run in the query; the cap is applied after that
 * filter, and DEG-like tables are always queried on their own so an old
 * `deg.tsv` stays reachable.
 */

const TABLE_SUFFIXES = [".tsv", ".csv", ".txt", ".xlsx"] as const;
const CHAT_TABLE_CAP = 40;
const CHAT_OTHER_CAP = 20;
const CHAT_DEG_CAP = 40;
const CHAT_LIST_CAP = 80;
const CHAT_SEARCH_CAP = 60;
/**
 * Newest rows always considered for the unfiltered listing. A fresh upload of
 * a kind no type filter matches (VCF/BED/GTF/FASTA/H5AD/RDS/archive…) used to
 * be missing from `list_uploaded_files`, so the model told the researcher their
 * just-uploaded file did not exist.
 */
const CHAT_RECENT_CAP = 20;
const BIND_CAP = 80;
const MENTION_CAP = 200;
const PICKER_CAP = 80;
const PDF_CAP = 20;

export type ProjectFileRecord = {
  id: string;
  projectId: string;
  kind: string;
  name: string;
  relPath: string;
  size: bigint;
  sha256: string;
  createdAt: Date;
  mime?: string;
};

export type BindableProjectFile = {
  id: string;
  name: string;
  relPath: string;
  jobId: string | null;
  label: string;
};

function tableSuffixOr(): Prisma.ProjectFileWhereInput[] {
  return TABLE_SUFFIXES.map((suffix) => ({ name: { endsWith: suffix } }));
}

function degNameOr(): Prisma.ProjectFileWhereInput[] {
  return ["deg", "de_results", "volcano", "diffexp"].map((token) => ({ name: { contains: token } }));
}

export function fastqFileWhere(projectId: string): Prisma.ProjectFileWhereInput {
  return {
    projectId,
    OR: [
      { kind: "fastq" },
      { name: { endsWith: ".fastq.gz" } },
      { name: { endsWith: ".fq.gz" } },
      { name: { endsWith: ".fastq" } },
      { name: { endsWith: ".fq" } },
    ],
  };
}

function sortForDisplay<T extends { name: string; createdAt: Date }>(files: T[]): T[] {
  return [...files].sort((a, b) => {
    const deg = Number(isDegLikeName(b.name)) - Number(isDegLikeName(a.name));
    if (deg) return deg;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });
}

async function findDegTables(projectId: string, take: number): Promise<ProjectFileRecord[]> {
  const rows = await prisma.projectFile.findMany({
    where: {
      projectId,
      AND: [{ OR: tableSuffixOr() }, { OR: degNameOr() }, { NOT: { name: { contains: "analysis_steps" } } }],
    },
    orderBy: { createdAt: "desc" },
    take,
  });
  return rows.filter((row) => isDegLikeName(row.name) && !isIntermediateTableName(row.name));
}

async function findTableFiles(
  projectId: string,
  take: number,
  opts?: { excludeIntermediate?: boolean },
): Promise<ProjectFileRecord[]> {
  const where: Prisma.ProjectFileWhereInput = {
    projectId,
    AND: [
      { OR: tableSuffixOr() },
      ...(opts?.excludeIntermediate ? [{ NOT: { name: { contains: "analysis_steps" } } } as Prisma.ProjectFileWhereInput] : []),
    ],
  };
  const rows = await prisma.projectFile.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take,
  });
  if (!opts?.excludeIntermediate) return rows;
  return rows.filter((row) => !isIntermediateTableName(row.name));
}

async function findOtherFiles(projectId: string, take: number): Promise<ProjectFileRecord[]> {
  return prisma.projectFile.findMany({
    where: {
      projectId,
      OR: [
        { kind: "fastq" },
        { name: { endsWith: ".pdf" } },
        { name: { endsWith: ".docx" } },
        { name: { endsWith: ".pptx" } },
        { name: { endsWith: ".xlsx" } },
        { name: { endsWith: ".bam" } },
        { name: { endsWith: ".fastq.gz" } },
        { name: { endsWith: ".fq.gz" } },
        { name: { endsWith: ".fastq" } },
        { name: { endsWith: ".fq" } },
      ],
    },
    orderBy: { createdAt: "desc" },
    take,
  });
}

/** Tables, reads, and PDFs for data-QA / inspection. Cap applies after the type filter. */
export async function listInspectionFiles(projectId: string): Promise<ProjectFileRecord[]> {
  const [deg, tables, fastq] = await Promise.all([
    findDegTables(projectId, CHAT_DEG_CAP),
    findTableFiles(projectId, CHAT_TABLE_CAP),
    prisma.projectFile.findMany({
      where: fastqFileWhere(projectId),
      orderBy: { createdAt: "desc" },
      take: CHAT_TABLE_CAP,
    }),
  ]);
  return dedupeByRelPath([...deg, ...tables, ...fastq]);
}

export async function listProjectPdfs(projectId: string, hint?: string): Promise<ProjectFileRecord[]> {
  const mentions = hint ? fileMentions(hint) : { jobIds: [], paths: [] };
  const pdfPaths = mentions.paths.filter((path) => path.toLowerCase().endsWith(".pdf"));
  if (pdfPaths.length || mentions.jobIds.length) {
    const named = await filesMatchingHint(projectId, hint || "");
    const pdfs = named.filter((file) => file.name.toLowerCase().endsWith(".pdf"));
    if (pdfs.length) return sortForDisplay(pdfs);
  }
  const rows = await prisma.projectFile.findMany({
    where: { projectId, name: { endsWith: ".pdf" } },
    orderBy: { createdAt: "desc" },
    take: PDF_CAP,
  });
  return dedupeByRelPath(rows);
}

/** Kinds the existing type filters already reach; the recent fallback skips them. */
function listedByTypeFilters(file: { name: string; kind: string }): boolean {
  const name = file.name.toLowerCase();
  if (file.kind === "fastq") return true;
  if (TABLE_SUFFIXES.some((suffix) => name.endsWith(suffix))) return true;
  if (name.endsWith(".pdf") || name.endsWith(".docx") || name.endsWith(".pptx") || name.endsWith(".bam")) return true;
  return /\.(fastq|fq)(\.gz)?$/.test(name);
}

export async function loadProjectFilesForChat(
  projectId: string,
  query?: string,
): Promise<{ files: ProjectFileRecord[]; total: number }> {
  const total = await prisma.projectFile.count({ where: { projectId } });
  const q = query?.trim();
  if (q) {
    const rows = await prisma.projectFile.findMany({
      where: {
        projectId,
        OR: [{ name: { contains: q } }, { relPath: { contains: q } }],
      },
      orderBy: { createdAt: "desc" },
      take: CHAT_SEARCH_CAP,
    });
    return { files: sortForDisplay(dedupeByRelPath(rows)), total };
  }
  const [deg, tables, others, recent] = await Promise.all([
    findDegTables(projectId, CHAT_DEG_CAP),
    findTableFiles(projectId, CHAT_TABLE_CAP),
    findOtherFiles(projectId, CHAT_OTHER_CAP),
    prisma.projectFile.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      take: CHAT_RECENT_CAP,
    }),
  ]);
  const known = new Set([...deg, ...tables, ...others].map((file) => file.relPath));
  const extras = recent.filter((file) => !known.has(file.relPath) && !listedByTypeFilters(file));
  const files = sortForDisplay(dedupeByRelPath([...deg, ...tables, ...others, ...extras])).slice(0, CHAT_LIST_CAP);
  return { files, total };
}

/**
 * Resolve a chat read. One exact `relPath` wins. A bare name that hits several
 * jobs stays ambiguous so the model has to pick a path or job id.
 */
export async function findProjectFilesByName(projectId: string, wanted: string): Promise<ProjectFileRecord[]> {
  const q = wanted.trim().slice(0, 240);
  if (!q) return [];
  const rows = await prisma.projectFile.findMany({
    where: {
      projectId,
      OR: [{ name: { contains: q } }, { relPath: { contains: q } }],
    },
    orderBy: { createdAt: "desc" },
    take: CHAT_SEARCH_CAP,
  });
  const deduped = dedupeByRelPath(rows);
  const exactRel = deduped.filter((file) => file.relPath === q || file.relPath.replace(/\\/g, "/") === q.replace(/\\/g, "/"));
  if (exactRel.length) return exactRel;
  const ql = q.toLowerCase();
  const exactName = deduped.filter((file) => file.name.toLowerCase() === ql);
  if (exactName.length) return exactName;
  const baseHits = deduped.filter((file) => {
    const name = file.name.replace(/\\/g, "/").toLowerCase();
    const base = name.split("/").pop() || name;
    const rel = file.relPath.replace(/\\/g, "/").toLowerCase();
    return base === ql || name.endsWith(`/${ql}`) || rel.endsWith(`/${ql}`);
  });
  return baseHits;
}

async function filesMatchingHint(projectId: string, hint: string): Promise<ProjectFileRecord[]> {
  const mentions = fileMentions(hint);
  if (!mentions.jobIds.length && !mentions.paths.length) return [];
  const or: Prisma.ProjectFileWhereInput[] = [];
  for (const id of mentions.jobIds) or.push({ relPath: { contains: id } });
  for (const path of mentions.paths) {
    const base = path.split(/[/\\]/).pop() || path;
    or.push({ name: { contains: base } });
    if (path.includes("/") || path.includes("\\")) or.push({ relPath: { contains: path } });
  }
  const rows = await prisma.projectFile.findMany({
    where: { projectId, OR: or },
    orderBy: { createdAt: "desc" },
    take: MENTION_CAP,
  });
  return dedupeByRelPath(rows).filter((file) => file.projectId === projectId && matchesFileMention(file, mentions));
}

async function collectStageable(projectId: string, pipelineId: string): Promise<ProjectFileRecord[]> {
  let rows: ProjectFileRecord[] = [];
  if (pipelineId === "plot-agent-v1") {
    const [deg, tables] = await Promise.all([
      findDegTables(projectId, BIND_CAP),
      findTableFiles(projectId, BIND_CAP, { excludeIntermediate: true }),
    ]);
    rows = [...deg, ...tables];
  } else if (pipelineId === "bulk-rnaseq-fastq-v1") {
    const [reads, meta] = await Promise.all([
      prisma.projectFile.findMany({
        where: fastqFileWhere(projectId),
        orderBy: { createdAt: "desc" },
        take: BIND_CAP,
      }),
      prisma.projectFile.findMany({
        where: {
          projectId,
          OR: [{ kind: "metadata" }, { name: { contains: "metadata" } }],
        },
        orderBy: { createdAt: "desc" },
        take: BIND_CAP,
      }),
    ]);
    rows = [...reads, ...meta];
  } else if (pipelineId === "bulk-rnaseq-v1") {
    rows = await prisma.projectFile.findMany({
      where: {
        projectId,
        OR: [
          { kind: { in: ["counts", "metadata"] } },
          { name: { contains: "count" } },
          { name: { contains: "metadata" } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: BIND_CAP,
    });
  } else {
    const [deg, tables, reads] = await Promise.all([
      findDegTables(projectId, BIND_CAP),
      findTableFiles(projectId, BIND_CAP, { excludeIntermediate: true }),
      prisma.projectFile.findMany({
        where: fastqFileWhere(projectId),
        orderBy: { createdAt: "desc" },
        take: BIND_CAP,
      }),
    ]);
    rows = [...deg, ...tables, ...reads];
  }
  return dedupeByRelPath(rows).filter(
    (file) =>
      file.projectId === projectId &&
      !isIntermediateTableName(file.name) &&
      Boolean(stageFileName(file.kind, file.name, pipelineId)),
  );
}

export function bindingHintFromParams(message: string | undefined, params: Record<string, unknown>): string {
  const bits: string[] = [];
  if (message?.trim()) bits.push(message.trim());
  for (const key of ["goal", "query", "message"]) {
    const value = params[key];
    if (typeof value === "string" && value.trim()) bits.push(value.trim());
  }
  return bits.join("\n");
}

function stageableMentionPool(files: ProjectFileRecord[], pipelineId: string, mentions: FileMentions): ProjectFileRecord[] {
  const explicitPath = mentions.paths.length > 0;
  return files.filter((file) => {
    if (!explicitPath && isIntermediateTableName(file.name)) return false;
    return Boolean(stageFileName(file.kind, file.name, pipelineId));
  });
}

/**
 * Inputs for a new draft. Plot-agent volcano keeps a single table and prefers
 * the newest DEG-like table in the project over `results/analysis_steps.tsv`.
 * A filename or job id in the user message binds that file when it exists here.
 * Files from another project are never included.
 */
export async function selectAutoBoundFiles(input: {
  projectId: string;
  pipelineId: string;
  hint?: string;
}): Promise<Array<{ id: string; name: string; relPath: string }>> {
  const hint = input.hint?.trim() || "";
  const mentions: FileMentions = hint ? fileMentions(hint) : { jobIds: [], paths: [] };
  let pool: ProjectFileRecord[] = [];
  if (mentions.jobIds.length || mentions.paths.length) {
    const mentioned = await filesMatchingHint(input.projectId, hint);
    if (mentioned.length) {
      const usable = stageableMentionPool(mentioned, input.pipelineId, mentions).filter(
        (file) => file.projectId === input.projectId,
      );
      if (!usable.length) return [];
      pool = usable;
    }
  }
  if (!pool.length) pool = await collectStageable(input.projectId, input.pipelineId);
  const collapsed = collapseByStageName(pool, input.pipelineId).kept.filter(
    (file) => file.projectId === input.projectId && stageFileName(file.kind, file.name, input.pipelineId),
  );
  return collapsed.slice(0, 12);
}

/** Re-pick list for the task card. The current binding stays even when it is old. */
export async function listBindableProjectFiles(input: {
  projectId: string;
  pipelineId: string;
  boundIds?: string[];
  query?: string;
}): Promise<BindableProjectFile[]> {
  const boundIds = [...new Set((input.boundIds || []).map(String).filter(Boolean))];
  const q = input.query?.trim() || "";
  const boundRows = boundIds.length
    ? await prisma.projectFile.findMany({
        where: { id: { in: boundIds }, projectId: input.projectId },
      })
    : [];
  const rows = q
    ? await prisma.projectFile.findMany({
        where: {
          projectId: input.projectId,
          OR: [{ name: { contains: q } }, { relPath: { contains: q } }],
        },
        orderBy: { createdAt: "desc" },
        take: PICKER_CAP,
      })
    : await collectStageable(input.projectId, input.pipelineId);
  const boundIdSet = new Set(boundRows.map((file) => file.id));
  const stageable = rows.filter(
    (file) => file.projectId === input.projectId && Boolean(stageFileName(file.kind, file.name, input.pipelineId)),
  );
  const merged = dedupeById([...boundRows, ...sortForDisplay(stageable)]);
  const capped: ProjectFileRecord[] = [];
  let extras = 0;
  for (const file of merged) {
    const pinned = boundIdSet.has(file.id);
    if (!pinned && extras >= PICKER_CAP) continue;
    if (!pinned) extras += 1;
    capped.push(file);
  }
  return capped.map((file) => ({
    id: file.id,
    name: file.name,
    relPath: file.relPath,
    jobId: jobIdFromRelPath(file.relPath),
    label: `${boundIdSet.has(file.id) ? "当前绑定 · " : ""}${formatFileIdentity(file)}`,
  }));
}

export { formatFileIdentity };
