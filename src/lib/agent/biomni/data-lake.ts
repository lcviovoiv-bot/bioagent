/**
 * BioAgent data lake bridge for BioAgent.
 *
 * Upstream BioAgent stores ~11GB of curated reference files under
 * `{BIOAGENT_PATH}/biomni_data/data_lake/` (see `upstream/biomni/biomni/env_desc.py`).
 * Many `biomni.tool.*` Python functions take an explicit `data_lake_path`.
 *
 * On Vercel we cannot ship the lake. BioAgent can still:
 *   1. List / search / describe entries from the vendored catalog (always).
 *   2. Optionally preview text files when `BIOAGENT_DATA_LAKE_PATH` is mounted
 *      (Tianhe / self-hosted Node).
 *   3. Inject that path into routed BioAgent tool plans so Tianhe runners call
 *      the real lake.
 *
 * Catalog source: `data-lake-catalog.json`, generated from `env_desc.py`.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import catalogJson from "./data-lake-catalog.json";

export type BioAgentDataLakeEntry = {
  id: string;
  description: string;
};

export const BIOAGENT_DATA_LAKE_CATALOG: BioAgentDataLakeEntry[] = catalogJson as BioAgentDataLakeEntry[];

/** S3 origin used by upstream `check_and_download_s3_files`. */
export const BIOAGENT_DATA_LAKE_S3 = "https://biomni-release.s3.amazonaws.com/data_lake";

/**
 * Canonical directory that *directly* contains lake files
 * (e.g. `sgRNA_KO_SP_human.txt`), matching BioAgent tool `data_lake_path`.
 *
 * Resolution order:
 *   1. `BIOAGENT_DATA_LAKE_PATH`
 *   2. `{BIOAGENT_PATH|BIOAGENT_DATA_PATH}/biomni_data/data_lake`
 *   3. `{BIOAGENT_PATH|BIOAGENT_DATA_PATH}/data_lake` (a1.py prompt layout)
 */
export function resolveBioAgentDataLakePath(): string | undefined {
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
  const path = resolveBioAgentDataLakePath();
  const mounted = Boolean(path && existsSync(/*turbopackIgnore: true*/ path));
  return { path, mounted, catalogCount: BIOAGENT_DATA_LAKE_CATALOG.length };
}

function normalizeQuery(q: string): string {
  return q.trim().toLowerCase();
}

export function searchBioAgentDataLake(query: string, limit = 20): BioAgentDataLakeEntry[] {
  const q = normalizeQuery(query);
  const max = Math.max(1, Math.min(Math.floor(limit) || 20, 50));
  if (!q) return BIOAGENT_DATA_LAKE_CATALOG.slice(0, max);

  const scored = BIOAGENT_DATA_LAKE_CATALOG.map((entry) => {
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

export function describeBioAgentDataLakeFile(id: string): BioAgentDataLakeEntry | undefined {
  const needle = id.trim();
  if (!needle) return undefined;
  return (
    BIOAGENT_DATA_LAKE_CATALOG.find((e) => e.id === needle) ||
    BIOAGENT_DATA_LAKE_CATALOG.find((e) => e.id.toLowerCase() === needle.toLowerCase())
  );
}

/** Safe join under the lake root — rejects path traversal. */
export function resolveLakeFileAbs(fileId: string): string | undefined {
  const root = resolveBioAgentDataLakePath();
  if (!root) return undefined;
  const base = resolve(/*turbopackIgnore: true*/ root);
  const abs = resolve(/*turbopackIgnore: true*/ base, fileId);
  if (abs !== base && !abs.startsWith(base + sep)) return undefined;
  return abs;
}

export function listMountedLakeFiles(limit = 100): string[] {
  const root = resolveBioAgentDataLakePath();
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
export function previewBioAgentDataLakeFile(
  fileId: string,
  maxChars = 4000,
): { ok: boolean; text: string; bytes?: number; error?: string } {
  const entry = describeBioAgentDataLakeFile(fileId);
  const id = entry?.id ?? fileId.trim();
  if (!id) return { ok: false, text: "", error: "缺少文件名" };

  const abs = resolveLakeFileAbs(id);
  if (!abs) {
    return {
      ok: false,
      text: "",
      error: `数据湖未挂载（设置 BIOAGENT_DATA_LAKE_PATH）。目录条目仍可查：${entry?.description ?? id}`,
    };
  }
  if (!existsSync(/*turbopackIgnore: true*/ abs)) {
    return {
      ok: false,
      text: "",
      error: `挂载目录中没有「${id}」。可从 ${BIOAGENT_DATA_LAKE_S3}/${encodeURIComponent(id)} 同步到数据湖根目录。`,
    };
  }
  if (!TEXT_EXT.test(id)) {
    try {
      const st = statSync(/*turbopackIgnore: true*/ abs);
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
    const buf = readFileSync(/*turbopackIgnore: true*/ abs);
    const cap = Math.max(200, Math.min(maxChars, 20_000));
    const text = buf.subarray(0, cap).toString("utf8");
    const truncated = buf.length > cap;
    return {
      ok: true,
      bytes: buf.length,
      text: truncated ? `${text}\n…（已截断，全文 ${buf.length} bytes）` : text,
    };
  } catch (e) {
    return { ok: false, text: "", error: e instanceof Error ? e.message : String(e) };
  }
}

/** Args merge for routed BioAgent tools that expect `data_lake_path`. */
export function withInjectedDataLakePath(args: Record<string, unknown>): Record<string, unknown> {
  const path = resolveBioAgentDataLakePath();
  if (!path) return { ...args };
  if (args.data_lake_path != null && String(args.data_lake_path).trim()) return { ...args };
  return { ...args, data_lake_path: path };
}

export function formatCatalogLines(entries: BioAgentDataLakeEntry[]): string {
  return entries.map((e) => `- ${e.id}：${e.description}`).join("\n");
}
