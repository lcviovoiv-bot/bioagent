/**
 * 「结果文件夹」入参归一。
 *
 * 上游 `imports/result-folder` 与 `skills/{id}/apply-result-folder` 的请求体没有
 * 样本（INV-09 E3-1），所以这里只定**我方**能自洽的两条形态，并且两条都接受：
 * - `{"paths":["results/de.csv", ...]}`：调用方已经知道清单（浏览器上传后就有）。
 * - `{"folder":"/abs/path"}`：服务器本地目录，须在白名单根内。
 *
 * `metrics` 是分析产出的一层数值摘要（`{"significant_up":454,"y_genes_significant":0}`），
 * 门控只对它求值 —— 技能包不假装能重算统计，只负责「证据齐不齐、数字过不过线」。
 */
import {
  MAX_RELATIVE_CHARS,
  normalizeRelativePath,
} from "./know-how";
import { scanResultFolder } from "./know-how-import";

export interface ResultPathsBody {
  paths?: unknown;
  folder?: unknown;
  metrics?: unknown;
}

export type ResolvedPaths =
  | { ok: true; paths: string[]; source: "inline" | "folder" }
  | { ok: false; status: 400; reason: string; message: string };

export function resolveResultPaths(body: ResultPathsBody): ResolvedPaths {
  if (Array.isArray(body.paths)) {
    const paths: string[] = [];
    for (const raw of body.paths) {
      if (typeof raw !== "string" || raw.length > MAX_RELATIVE_CHARS) continue;
      const safe = normalizeRelativePath(raw);
      if (safe) paths.push(safe);
    }
    if (paths.length === 0) {
      return { ok: false, status: 400, reason: "no_paths", message: "paths 里没有合法相对路径" };
    }
    return { ok: true, paths: [...new Set(paths)].sort(), source: "inline" };
  }
  if (typeof body.folder === "string" && body.folder.trim()) {
    const scanned = scanResultFolder(body.folder.trim());
    if (!scanned.ok) {
      return { ok: false, status: 400, reason: scanned.reason, message: scanned.message };
    }
    return { ok: true, paths: scanned.paths, source: "folder" };
  }
  return { ok: false, status: 400, reason: "no_input", message: "需要 paths 或 folder" };
}

/** 只接受有限数字；其余键丢弃（宁缺勿错，缺指标在门控里等于不通过）。 */
export function parseMetrics(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
  }
  return out;
}
