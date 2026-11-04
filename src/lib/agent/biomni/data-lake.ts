/**
 * Biomni data lake bridge for BioAgent.
 *
 * Upstream Biomni stores ~11GB of curated reference files under
 * `{BIOMNI_PATH}/biomni_data/data_lake/` (see `upstream/biomni/biomni/env_desc.py`).
 * Many `biomni.tool.*` Python functions take an explicit `data_lake_path`.
 *
 * On Vercel we cannot ship the lake. BioAgent can still:
 *   1. List / search / describe entries from the vendored catalog (always).
 *   2. Optionally preview text files when `BIOMNI_DATA_LAKE_PATH` is mounted
 *      (Tianhe / self-hosted Node).
 *   3. Inject that path into routed Biomni tool plans so Tianhe runners call
 *      the real lake.
 *
 * Catalog source: `data-lake-catalog.json`, generated from `env_desc.py`.
 */

import { existsSync, lstatSync, openSync, closeSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { join, resolve, sep, relative, isAbsolute } from "node:path";
import { refFor, resolveDataPath } from "@/lib/data-service/io";
import catalogJson from "./data-lake-catalog.json";

export type BiomniDataLakeEntry = {
  id: string;
  description: string;
};

export const BIOMNI_DATA_LAKE_CATALOG: BiomniDataLakeEntry[] = catalogJson as BiomniDataLakeEntry[];

/** S3 origin used by upstream `check_and_download_s3_files`. */
export const BIOMNI_DATA_LAKE_S3 = "https://biomni-release.s3.amazonaws.com/data_lake";
export const BIOMNI_DATA_LAKE_PREVIEW_MAX_BYTES = 5 * 1024 * 1024;
export const BIOMNI_DATA_LAKE_PREVIEW_MAX_LINES = 200;

/**
 * Canonical directory that *directly* contains lake files
 * (e.g. `sgRNA_KO_SP_human.txt`), matching Biomni tool `data_lake_path`.
 *
 * Resolution order:
 *   1. `BIOMNI_DATA_LAKE_PATH`
 *   2. `{BIOMNI_PATH|BIOMNI_DATA_PATH}/biomni_data/data_lake`
 *   3. `{BIOMNI_PATH|BIOMNI_DATA_PATH}/data_lake` (a1.py prompt layout)
 */
export function resolveBiomniDataLakePath(): string | undefined {
  const direct = (process.env.BIOMNI_DATA_LAKE_PATH ?? "").trim();
  if (direct) return direct.replace(/\/+$/, "");

  const root = (process.env.BIOMNI_PATH ?? process.env.BIOMNI_DATA_PATH ?? "").trim().replace(/\/+$/, "");
  if (!root) return undefined;

  const nested = join(root, "biomni_data", "data_lake");
  if (existsSync(/*turbopackIgnore: true*/ nested)) return nested;

  const flat = join(root, "data_lake");
  if (existsSync(/*turbopackIgnore: true*/ flat)) return flat;

  // Prefer the nested layout even if not yet synced — matches A1 download target.
  return nested;
}

export function biomniDataLakeStatus(): {
  path: string | undefined;
  mounted: boolean;
  catalogCount: number;
} {
  const path = resolveBiomniDataLakePath();
  const mounted = Boolean(path && existsSync(/*turbopackIgnore: true*/ path));
  return { path, mounted, catalogCount: BIOMNI_DATA_LAKE_CATALOG.length };
}

function normalizeQuery(q: string): string {
  return q.trim().toLowerCase();
}

export function searchBiomniDataLake(query: string, limit = 20): BiomniDataLakeEntry[] {
  const q = normalizeQuery(query);
  const max = Math.max(1, Math.min(Math.floor(limit) || 20, 50));
  if (!q) return BIOMNI_DATA_LAKE_CATALOG.slice(0, max);

  const scored = BIOMNI_DATA_LAKE_CATALOG.map((entry) => {
    const id = entry.id.toLowerCase();
    const desc = entry.description.toLowerCase();
    let score = 0;
    if (id === q) score = 100;
    else if (id.includes(q)) score = 80;
    else if (desc.includes(q)) score = 50;
    else {
      const tokens = q.split(/[\s,_-]+/).filter(Boolean);
      const hits = tokens.filter((t) => id.includes(t) || desc.includes(t)).length;
      if (hits) score = 10 + hits * 5;
    }
    return { entry, score };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));

  return scored.slice(0, max).map((x) => x.entry);
}

export function describeBiomniDataLakeFile(id: string): BiomniDataLakeEntry | undefined {
  const needle = id.trim();
  if (!needle) return undefined;
  return (
    BIOMNI_DATA_LAKE_CATALOG.find((e) => e.id === needle) ||
    BIOMNI_DATA_LAKE_CATALOG.find((e) => e.id.toLowerCase() === needle.toLowerCase())
  );
}

/**
 * Safe join under the lake root — rejects path traversal.
 *
 * The lake is the `data-lake` root of the data service, so the file id is
 * addressed as `data://data-lake/<fileId>` and validated by the shared
 * containment rule. The mounted directory keeps its own resolution order
 * (`BIOMNI_DATA_LAKE_PATH`, then the `BIOMNI_PATH` layouts), which is why the
 * root is passed in explicitly instead of being read from `BIOMNI_DATA_LAKE_ROOT`.
 */
export function resolveLakeFileAbs(fileId: string): string | undefined {
  const root = resolveBiomniDataLakePath();
  if (!root) return undefined;
  try {
    return resolveDataPath(refFor("data-lake", fileId), { roots: { dataLake: root } }).abs;
  } catch {
    return undefined;
  }
}

/** Return a root-contained regular file only; symlinks (including links inside root) are refused. */
export function resolveSafeLakeRegularFile(fileId: string): { abs: string; sizeBytes: number } | undefined {
  const abs = resolveLakeFileAbs(fileId);
  const root = resolveBiomniDataLakePath();
  if (!abs || !root) return undefined;
  try {
    const rootReal = realpathSync(/*turbopackIgnore: true*/ root);
    const fileStat = lstatSync(/*turbopackIgnore: true*/ abs);
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) return undefined;
    const fileReal = realpathSync(/*turbopackIgnore: true*/ abs);
    const rel = relative(rootReal, fileReal);
    if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) return undefined;
    return { abs: fileReal, sizeBytes: fileStat.size };
  } catch {
    return undefined;
  }
}

export function listMountedLakeFiles(limit = 100): string[] {
  const root = resolveBiomniDataLakePath();
  if (!root || !existsSync(/*turbopackIgnore: true*/ root)) return [];
  try {
    return readdirSync(/*turbopackIgnore: true*/ root)
      .filter((name) => !name.startsWith("."))
      .sort()
      .slice(0, Math.max(1, Math.min(limit, 500)));
  } catch {
    return [];
  }
}

const TEXT_EXT = /\.(txt|tsv|csv|json|obo|md|fa|fasta|bed|gtf|gff3?)$/i;

/**
 * Preview the head of a mounted lake file (text-like only). Never throws.
 */
export function previewBiomniDataLakeFile(
  fileId: string,
  maxChars = 4000,
): { ok: boolean; text: string; bytes?: number; error?: string } {
  const entry = describeBiomniDataLakeFile(fileId);
  const id = entry?.id ?? fileId.trim();
  if (!id) return { ok: false, text: "", error: "缺少文件名" };

  const abs = resolveLakeFileAbs(id);
  if (!abs) {
    return {
      ok: false,
      text: "",
      error: `数据湖未挂载（设置 BIOMNI_DATA_LAKE_PATH）。目录条目仍可查：${entry?.description ?? id}`,
    };
  }
  const safeFile = resolveSafeLakeRegularFile(id);
  if (!safeFile) {
    if (!existsSync(/*turbopackIgnore: true*/ abs)) {
    return {
      ok: false,
      text: "",
      error: `挂载目录中没有「${id}」。可从 ${BIOMNI_DATA_LAKE_S3}/${encodeURIComponent(id)} 同步到数据湖根目录。`,
    };
    }
    return { ok: false, text: "", error: `「${id}」不是数据湖根目录内的普通文件，拒绝访问。` };
  }
  if (!TEXT_EXT.test(id)) {
    try {
      const st = statSync(/*turbopackIgnore: true*/ safeFile.abs);
      return {
        ok: false,
        text: "",
        bytes: st.size,
        error: `「${id}」是二进制/结构化文件（${st.size} bytes），对话内不直接展开；依赖它的 BioAgent 工具会在天河用 data_lake_path 读取。`,
      };
    } catch (e) {
      return { ok: false, text: "", error: e instanceof Error ? e.message : String(e) };
    }
  }
  try {
    const fileBytes = safeFile.sizeBytes;
    const previewMaxBytes = BIOMNI_DATA_LAKE_PREVIEW_MAX_BYTES;
    if (fileBytes > previewMaxBytes) {
      return { ok: false, text: "", bytes: fileBytes, error: `「${id}」超过预览字节配额（${previewMaxBytes} bytes）。` };
    }
    const cap = Math.max(200, Math.min(maxChars, 20_000));
    const byteCap = Math.min(cap, previewMaxBytes);
    const fd = openSync(/*turbopackIgnore: true*/ safeFile.abs, "r");
    let buf: Buffer;
    try {
      buf = Buffer.alloc(byteCap);
      const n = readSync(fd, buf, 0, byteCap, 0);
      buf = buf.subarray(0, n);
    } finally { closeSync(fd); }
    let text = buf.toString("utf8");
    const lines = text.split(/\r?\n/);
    const lineCapped = lines.length > BIOMNI_DATA_LAKE_PREVIEW_MAX_LINES;
    if (lineCapped) text = lines.slice(0, BIOMNI_DATA_LAKE_PREVIEW_MAX_LINES).join("\n");
    const truncated = fileBytes > buf.length || lineCapped;
    return {
      ok: true,
      bytes: fileBytes,
      text: truncated ? `${text}\n…（已截断，全文 ${fileBytes} bytes）` : text,
    };
  } catch (e) {
    return { ok: false, text: "", error: e instanceof Error ? e.message : String(e) };
  }
}

/** Args merge for routed Biomni tools that expect `data_lake_path`. */
export function withInjectedDataLakePath(args: Record<string, unknown>): Record<string, unknown> {
  const path = resolveBiomniDataLakePath();
  if (!path) return { ...args };
  if (args.data_lake_path != null && String(args.data_lake_path).trim()) return { ...args };
  return { ...args, data_lake_path: path };
}

export function formatCatalogLines(entries: BiomniDataLakeEntry[]): string {
  return entries.map((e) => `- ${e.id}：${e.description}`).join("\n");
}
