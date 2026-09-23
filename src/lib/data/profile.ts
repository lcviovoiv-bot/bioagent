import { inferInputKind, type InputKind } from "@/lib/files";
import { parseMeta, parseTsv } from "@/lib/pipelines/deseq";

export type DataIssue = {
  level: "error" | "warn" | "info";
  code: string;
  message: string;
};

export type FileProfile = {
  name: string;
  declaredKind: InputKind;
  detectedKind: InputKind;
  kindChanged: boolean;
  rows: number;
  cols: number;
  headers: string[];
  samples?: string[];
  groups?: Record<string, number>;
  issues: DataIssue[];
  suggestedPipeline?: "bulk-rnaseq-v1" | "plot-agent-v1" | "unknown";
  cleanedText?: string;
  summary: string;
};

export type DataContract = {
  version: "biogenius.data-contract/v1";
  ready: boolean;
  blockingIssues: DataIssue[];
  files: Array<{
    name: string;
    kind: InputKind;
    rows: number;
    cols: number;
    sha256?: string;
  }>;
  sampleNames: string[];
  groups: Record<string, number>;
  suggestedPipelines: string[];
};

function looksNumeric(cell: string) {
  if (!cell.trim()) return true;
  return /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(cell.trim());
}

export function detectTableKind(filename: string, text: string): InputKind {
  const rows = parseTsv(text);
  if (!rows.length) return inferInputKind(filename);
  const header = rows[0].map((h) => h.trim().toLowerCase());
  if (header.includes("log2fc") || header.includes("padj") || header.includes("pvalue") || header.includes("p-value")) {
    return "table";
  }
  if (
    (header.includes("sample") || header.includes("id")) &&
    (header.includes("group") || header.includes("condition"))
  ) {
    return "metadata";
  }
  if (header[0] === "gene" || header[0] === "genes" || header[0] === "gene_id" || header[0] === "symbol") {
    const sampleish = header.slice(1);
    const body = rows.slice(1, Math.min(rows.length, 20));
    const numeric = body.every((r) => r.slice(1, header.length).every(looksNumeric));
    if (sampleish.length >= 2 && numeric) return "counts";
  }
  return inferInputKind(filename);
}

export function cleanTableText(text: string): string {
  const rows = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim() && !l.trim().startsWith("#"));
  if (!rows.length) return "";
  const delim = rows[0].includes("\t") ? "\t" : ",";
  const parsed = rows.map((l) => l.split(delim).map((c) => c.trim()));
  if (parsed[0]) {
    parsed[0] = parsed[0].map((h) => {
      const x = h.toLowerCase();
      if (x === "id" || x === "sample_id" || x === "sampleid") return "sample";
      if (x === "condition" || x === "cond" || x === "treatment") return "group";
      if (x === "genes" || x === "gene_id" || x === "geneid" || x === "symbol") return "gene";
      if (x === "log2foldchange" || x === "log2_fold_change") return "log2FC";
      if (x === "p-value" || x === "p.value" || x === "pval") return "pvalue";
      if (x === "p.adj" || x === "fdr" || x === "qvalue" || x === "adj.p.val") return "padj";
      if (x === "basemean" || x === "base_mean") return "baseMean";
      return h;
    });
  }
  const width = Math.max(...parsed.map((r) => r.length));
  const keep: boolean[] = Array.from({ length: width }, (_, i) => parsed.some((r) => (r[i] || "").trim()));
  const slim = parsed.map((r) => r.filter((_, i) => keep[i]));
  return slim.map((r) => r.join("\t")).join("\n") + "\n";
}

export function profileTableFile(input: { name: string; text: string; declaredKind?: InputKind }): FileProfile {
  const cleanedText = cleanTableText(input.text);
  const declaredKind = input.declaredKind || inferInputKind(input.name);
  const detectedKind = detectTableKind(input.name, cleanedText || input.text);
  const issues: DataIssue[] = [];
  const rows = parseTsv(cleanedText);
  const headers = rows[0] || [];
  const body = rows.slice(1);

  if (!rows.length) {
    issues.push({ level: "error", code: "empty", message: "文件为空或无法解析" });
  }
  if (declaredKind !== detectedKind) {
    issues.push({
      level: "warn",
      code: "kind_mismatch",
      message: `文件名像「${declaredKind}」，但内容更像「${detectedKind}」。平台已按内容识别，避免跑错流程。`,
    });
  }

  let samples: string[] | undefined;
  let groups: Record<string, number> | undefined;
  let suggestedPipeline: FileProfile["suggestedPipeline"] = "unknown";

  if (detectedKind === "counts") {
    suggestedPipeline = "bulk-rnaseq-v1";
    samples = headers.slice(1);
    if (samples.length < 2) {
      issues.push({ level: "error", code: "few_samples", message: "counts 至少需要 2 个样本列" });
    }
    const nonNumeric = body.slice(0, 50).flatMap((r, i) =>
      r.slice(1, headers.length).flatMap((c, j) => (looksNumeric(c) ? [] : [`第 ${i + 2} 行列 ${headers[j + 1]}`])),
    );
    if (nonNumeric.length) {
      issues.push({
        level: "error",
        code: "non_numeric",
        message: `表达量矩阵存在非数值：${nonNumeric.slice(0, 3).join("、")}`,
      });
    }
    const dup = samples.filter((s, i) => samples!.indexOf(s) !== i);
    if (dup.length) issues.push({ level: "warn", code: "dup_sample", message: `重复样本列：${[...new Set(dup)].join(", ")}` });
    issues.push({
      level: "info",
      code: "counts_shape",
      message: `识别为 counts 矩阵：${body.length} 基因 × ${samples.length} 样本`,
    });
  } else if (detectedKind === "metadata") {
    suggestedPipeline = "bulk-rnaseq-v1";
    try {
      const meta = parseMeta(cleanedText);
      samples = meta.map((m) => m.sample);
      groups = {};
      for (const m of meta) groups[m.group] = (groups[m.group] || 0) + 1;
      for (const [g, n] of Object.entries(groups)) {
        if (n < 2) {
          issues.push({
            level: "error",
            code: "group_size",
            message: `分组「${g}」仅 ${n} 个样本，差异分析每组至少需要 2 个`,
          });
        }
      }
      if (Object.keys(groups).length < 2) {
        issues.push({ level: "error", code: "one_group", message: "metadata 至少需要 2 个分组（如 ctrl / treat）" });
      }
      issues.push({
        level: "info",
        code: "meta_shape",
        message: `识别为样本表：${meta.length} 样本，分组 ${Object.entries(groups)
          .map(([g, n]) => `${g}=${n}`)
          .join(", ")}`,
      });
    } catch (e) {
      issues.push({ level: "error", code: "meta_parse", message: e instanceof Error ? e.message : "metadata 解析失败" });
    }
  } else if (detectedKind === "table") {
    suggestedPipeline = "plot-agent-v1";
    const need = ["gene", "log2fc", "padj"];
    const lower = headers.map((h) => h.toLowerCase());
    for (const n of need) {
      if (!lower.includes(n) && !(n === "log2fc" && lower.includes("log2foldchange"))) {
        issues.push({ level: "warn", code: "deg_col", message: `差异结果表建议包含列：${n}` });
      }
    }
    issues.push({
      level: "info",
      code: "deg_shape",
      message: `识别为差异基因表（DEG）：${body.length} 行，适合 Plot Agent 画火山图，不适合直接做 Bulk RNA-Seq`,
    });
  }

  const errors = issues.filter((i) => i.level === "error").length;
  const warns = issues.filter((i) => i.level === "warn").length;
  const summary =
    `${input.name} → ${detectedKind}` +
    (detectedKind !== declaredKind ? `（文件名曾标为 ${declaredKind}）` : "") +
    `；${body.length} 行 × ${Math.max(0, headers.length)} 列` +
    (errors ? `；${errors} 个错误` : "") +
    (warns ? `；${warns} 个警告` : "") +
    (suggestedPipeline !== "unknown" ? `；建议流程 ${suggestedPipeline}` : "");

  return {
    name: input.name,
    declaredKind,
    detectedKind,
    kindChanged: declaredKind !== detectedKind,
    rows: body.length,
    cols: headers.length,
    headers,
    samples,
    groups,
    issues,
    suggestedPipeline,
    cleanedText,
    summary,
  };
}

export function crossCheckCountsAndMeta(counts?: FileProfile, meta?: FileProfile): DataIssue[] {
  if (!counts || !meta) return [];
  if (counts.detectedKind !== "counts" || meta.detectedKind !== "metadata") return [];
  const issues: DataIssue[] = [];
  const cs = new Set(counts.samples || []);
  const ms = new Set(meta.samples || []);
  const missingInMeta = [...cs].filter((s) => !ms.has(s));
  const missingInCounts = [...ms].filter((s) => !cs.has(s));
  if (missingInMeta.length) {
    issues.push({
      level: "error",
      code: "sample_mismatch",
      message: `counts 中有样本未出现在 metadata：${missingInMeta.slice(0, 8).join(", ")}`,
    });
  }
  if (missingInCounts.length) {
    issues.push({
      level: "warn",
      code: "extra_meta",
      message: `metadata 中有样本不在 counts：${missingInCounts.slice(0, 8).join(", ")}`,
    });
  }
  if (!missingInMeta.length && !missingInCounts.length) {
    issues.push({ level: "info", code: "paired", message: "counts 与 metadata 样本名一致，可做 Bulk RNA-Seq" });
  }
  return issues;
}

export function projectDataReport(profiles: FileProfile[]): {
  profiles: FileProfile[];
  crossIssues: DataIssue[];
  readyFor: string[];
  headline: string;
} {
  const counts = profiles.find((p) => p.detectedKind === "counts");
  const meta = profiles.find((p) => p.detectedKind === "metadata");
  const deg = profiles.find((p) => p.detectedKind === "table");
  const crossIssues = crossCheckCountsAndMeta(counts, meta);
  const readyFor: string[] = [];
  const blocking = [...profiles.flatMap((p) => p.issues), ...crossIssues].filter((i) => i.level === "error");
  if (counts && meta && !blocking.some((i) => ["sample_mismatch", "group_size", "one_group", "few_samples"].includes(i.code))) {
    readyFor.push("bulk-rnaseq-v1");
  }
  if (deg && !deg.issues.some((i) => i.level === "error")) readyFor.push("plot-agent-v1");

  let headline = "已完成数据体检。";
  if (blocking.length) headline = `发现 ${blocking.length} 个阻塞问题，提交前请先处理。`;
  else if (readyFor.length) headline = `数据可用：${readyFor.join("、")}`;
  else headline = "已解析文件，但还不足以启动分析，请按提示补齐。";

  return { profiles, crossIssues, readyFor, headline };
}

export function buildDataContract(
  profiles: FileProfile[],
  hashes: Record<string, string> = {},
): DataContract {
  const report = projectDataReport(profiles);
  const blockingIssues = [...profiles.flatMap((p) => p.issues), ...report.crossIssues].filter(
    (issue) => issue.level === "error",
  );
  const counts = profiles.find((p) => p.detectedKind === "counts");
  const meta = profiles.find((p) => p.detectedKind === "metadata");
  return {
    version: "biogenius.data-contract/v1",
    ready: blockingIssues.length === 0 && report.readyFor.length > 0,
    blockingIssues,
    files: profiles.map((profile) => ({
      name: profile.name,
      kind: profile.detectedKind,
      rows: profile.rows,
      cols: profile.cols,
      sha256: hashes[profile.name],
    })),
    sampleNames: [...new Set([...(counts?.samples || []), ...(meta?.samples || [])])],
    groups: meta?.groups || {},
    suggestedPipelines: report.readyFor,
  };
}
