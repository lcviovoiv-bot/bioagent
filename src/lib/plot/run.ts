import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { mkdir, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { fileURLToPath } from "url";
import { parseTsv, type DegRow } from "@/lib/pipelines/deseq";
import { plotPython } from "@/lib/plan/analysis-script";
import {
  figureTitle,
  publicationSvg,
  type PlotKind,
} from "@/lib/plot/captions";
import type { VolcanoOptions } from "@/lib/plot/volcano";
import { pca } from "@/lib/pipelines/real/stats";
import { readMatrix } from "@/lib/pipelines/real/tables";

const PLOT_SCRIPT = fileURLToPath(new URL("../plan/plot_figures.py", import.meta.url));

export {
  FIGURE_UI_CAPTIONS,
  PLOT_KINDS,
  SCIENTIFIC_TITLES,
  figureScientificAlt,
  figureTitle,
  figureUiCaption,
  publicationFigureBytes,
  publicationSvg,
  type PlotKind,
} from "@/lib/plot/captions";

const PAPER_BG = "#ffffff";
const AXIS = "#334155";
const INK = "#0f172a";

function xmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function svgWrap(inner: string, w = 640, h = 420) {
  return publicationSvg(`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="100%" height="100%" fill="${PAPER_BG}"/>
  ${inner}
</svg>`);
}

function titleText(kind: PlotKind, title: string | undefined, w: number): string {
  const text = xmlText(figureTitle(kind, title));
  return `<text x="${w / 2}" y="28" text-anchor="middle" fill="${INK}" font-size="16" font-family="sans-serif">${text}</text>`;
}

function degTable(rows: DegRow[]): string {
  const lines = ["gene\tbaseMean\tlog2FC\tpvalue\tpadj"];
  for (const row of rows) {
    lines.push([row.gene, row.baseMean, row.log2FC, row.pvalue, row.padj].join("\t"));
  }
  return lines.join("\n") + "\n";
}

/** Pure-SVG volcano used when matplotlib is unavailable (CI / lean hosts). */
export function volcanoSvgFallback(
  rows: DegRow[],
  title?: string,
  opts?: { padjCutoff?: number; log2fcCutoff?: number },
): string {
  const w = 640;
  const h = 420;
  const pad = 50;
  const padjCut = opts?.padjCutoff ?? 0.05;
  const fcCut = opts?.log2fcCutoff ?? 1;
  const points = rows
    .map((row) => {
      const x = row.log2FC;
      const y = row.padj > 0 ? -Math.log10(row.padj) : 0;
      return { gene: row.gene, x, y, up: x >= fcCut && row.padj <= padjCut, down: x <= -fcCut && row.padj <= padjCut };
    })
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const maxAbsX = Math.max(2, ...points.map((p) => Math.abs(p.x)));
  const maxY = Math.max(2, ...points.map((p) => p.y));
  const sx = (x: number) => pad + ((x + maxAbsX) / (2 * maxAbsX)) * (w - pad * 2);
  const sy = (y: number) => h - pad - (y / maxY) * (h - pad * 2);
  const dots = points
    .slice(0, 800)
    .map((p) => {
      const fill = p.up ? "#dc2626" : p.down ? "#2563eb" : "#94a3b8";
      return `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="2.2" fill="${fill}" opacity="0.85"/>`;
    })
    .join("");
  const axes = `
  <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="${AXIS}" stroke-width="1.5"/>
  <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="${AXIS}" stroke-width="1.5"/>
  <text x="${w / 2}" y="${h - 14}" text-anchor="middle" fill="${AXIS}" font-size="12" font-family="sans-serif">log2 fold change</text>
  <text x="16" y="${h / 2}" text-anchor="middle" fill="${AXIS}" font-size="12" font-family="sans-serif" transform="rotate(-90 16 ${h / 2})">-log10 adjusted p</text>`;
  return svgWrap(`${titleText("volcano", title, w)}${axes}${dots}`, w, h);
}

/** Draw the volcano with matplotlib when present; otherwise fall back to SVG. */
export function volcanoSvg(rows: DegRow[], title?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "volcano-svg-"));
  try {
    const table = join(dir, "deg.tsv");
    const out = join(dir, "out");
    writeFileSync(table, degTable(rows));
    try {
      runMatplotlibVolcano({
        tablePath: table,
        outDir: out,
        title,
        sourceName: "deg.tsv",
      });
      return publicationSvg(readFileSync(join(out, "volcano.svg"), "utf8"));
    } catch {
      return volcanoSvgFallback(rows, title);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runMatplotlibVolcano(input: {
  tablePath: string;
  outDir: string;
  title?: string;
  padjCutoff?: number;
  log2fcCutoff?: number;
  topN?: number;
  sourceName?: string;
}): void {
  const args = [
    PLOT_SCRIPT,
    "--input",
    input.tablePath,
    "--out",
    input.outDir,
    "--kind",
    "volcano",
    "--padj",
    String(input.padjCutoff ?? 0.05),
    "--abs-log2fc",
    String(input.log2fcCutoff ?? 1),
    "--top-n",
    String(input.topN ?? 10),
    "--title",
    figureTitle("volcano", input.title),
    "--input-name",
    input.sourceName || "",
  ];
  const run = spawnSync(plotPython(), args, { encoding: "utf8" });
  if (run.status !== 0) {
    throw new Error(run.stderr || run.stdout || "matplotlib volcano failed");
  }
  for (const rel of ["volcano.svg", "figures/volcano.svg"]) {
    const path = join(input.outDir, rel);
    if (!existsSync(path)) continue;
    writeFileSync(path, publicationSvg(readFileSync(path, "utf8")));
  }
}

function writeVolcanoFallbackDelivery(
  outDir: string,
  sourceText: string,
  title: string | undefined,
  opts: { padjCutoff?: number; log2fcCutoff?: number; sourceName?: string },
): void {
  const rows = parseTsv(sourceText).slice(1).map((r) => ({
    gene: r[0] || "",
    baseMean: Number(r[1]) || 0,
    log2FC: Number(r[2]) || 0,
    pvalue: Number(r[3]) || 1,
    padj: Number(r[4] ?? r[3]) || 1,
  }));
  const svg = volcanoSvgFallback(rows, title, opts);
  const padjCut = opts.padjCutoff ?? 0.05;
  const fcCut = opts.log2fcCutoff ?? 1;
  let nUp = 0;
  let nDown = 0;
  let nNs = 0;
  for (const row of rows) {
    if (row.padj <= padjCut && row.log2FC >= fcCut) nUp += 1;
    else if (row.padj <= padjCut && row.log2FC <= -fcCut) nDown += 1;
    else nNs += 1;
  }
  const summary =
    `metric\tvalue\nn_plotted\t${rows.length}\nn_up\t${nUp}\nn_down\t${nDown}\nn_ns\t${nNs}\nn_padj_capped\t0\nkind\tvolcano\ninput\t${opts.sourceName || ""}\nrenderer\tsvg-fallback\n`;
  writeFileSync(join(outDir, "volcano.svg"), svg);
  writeFileSync(join(outDir, "figures", "volcano.svg"), svg);
  writeFileSync(join(outDir, "figures", "FIGURE_INDEX.md"), indexFor("volcano", "Volcano plot (SVG fallback)"));
  writeFileSync(join(outDir, "results", "result.tsv"), sourceText.endsWith("\n") ? sourceText : `${sourceText}\n`);
  writeFileSync(join(outDir, "results", "summary.tsv"), summary);
}

function summaryValue(summary: string, metric: string): string {
  const line = summary.split("\n").find((row) => row.startsWith(`${metric}\t`));
  return line ? line.split("\t")[1] || "" : "";
}

export function barSvg(
  labels: string[],
  values: number[],
  title?: string,
  kind: "bar" | "pca" = "bar",
): string {
  const w = 640;
  const h = 420;
  const pad = 50;
  const max = Math.max(...values, 1);
  const bw = (w - pad * 2) / Math.max(labels.length, 1);
  const bars = labels
    .map((lab, i) => {
      const bh = (values[i] / max) * (h - pad * 2);
      const x = pad + i * bw + 8;
      const y = h - pad - bh;
      return `<rect x="${x}" y="${y}" width="${Math.max(8, bw - 16)}" height="${bh}" fill="#1f6aa5" rx="4"/>
        <text x="${x + (bw - 16) / 2}" y="${h - pad + 16}" text-anchor="middle" fill="${INK}" font-size="10" font-family="sans-serif">${xmlText(lab)}</text>`;
    })
    .join("");
  return svgWrap(`${titleText(kind, title, w)}${bars}`);
}

function niceTicks(min: number, max: number, count = 5): number[] {
  const span = max - min || 1;
  const raw = span / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const first = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let t = first; t <= max + step * 1e-6; t += step) ticks.push(Number(t.toFixed(10)));
  return ticks;
}

/** PCA scatter with axes, ticks and variance-labelled axis titles. */
export function pcaSvg(
  points: { x: number; y: number; label: string }[],
  title: string,
  xlab: string,
  ylab: string,
): string {
  const w = 640;
  const h = 460;
  const left = 64;
  const right = 24;
  const top = 44;
  const bottom = 56;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const padFrac = 0.08;
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yMin = Math.min(...ys);
  const yMax = Math.max(...ys);
  const x0 = xMin - (xMax - xMin || 1) * padFrac;
  const x1 = xMax + (xMax - xMin || 1) * padFrac;
  const y0 = yMin - (yMax - yMin || 1) * padFrac;
  const y1 = yMax + (yMax - yMin || 1) * padFrac;
  const sx = (x: number) => left + ((x - x0) / (x1 - x0)) * (w - left - right);
  const sy = (y: number) => h - bottom - ((y - y0) / (y1 - y0)) * (h - top - bottom);
  const fmt = (v: number) => (Math.abs(v) >= 100 || Number.isInteger(v) ? v.toFixed(0) : v.toPrecision(2));
  const xt = niceTicks(x0, x1)
    .map(
      (t) =>
        `<line x1="${sx(t).toFixed(1)}" y1="${h - bottom}" x2="${sx(t).toFixed(1)}" y2="${h - bottom + 5}" stroke="${AXIS}"/>` +
        `<text x="${sx(t).toFixed(1)}" y="${h - bottom + 18}" text-anchor="middle" fill="${INK}" font-size="11" font-family="Arial, Helvetica, sans-serif">${fmt(t)}</text>`,
    )
    .join("");
  const yt = niceTicks(y0, y1)
    .map(
      (t) =>
        `<line x1="${left - 5}" y1="${sy(t).toFixed(1)}" x2="${left}" y2="${sy(t).toFixed(1)}" stroke="${AXIS}"/>` +
        `<text x="${left - 8}" y="${(sy(t) + 4).toFixed(1)}" text-anchor="end" fill="${INK}" font-size="11" font-family="Arial, Helvetica, sans-serif">${fmt(t)}</text>`,
    )
    .join("");
  const dots = points
    .map(
      (p) =>
        `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="4" fill="#0072B2" opacity="0.9"><title>${xmlText(p.label)}</title></circle>`,
    )
    .join("");
  const font = 'font-family="Arial, Helvetica, sans-serif"';
  return svgWrap(
    `<text x="${left}" y="26" fill="${INK}" font-size="14" ${font}>${xmlText(title)}</text>
  <line x1="${left}" y1="${h - bottom}" x2="${w - right}" y2="${h - bottom}" stroke="${AXIS}"/>
  <line x1="${left}" y1="${top}" x2="${left}" y2="${h - bottom}" stroke="${AXIS}"/>
  ${xt}${yt}${dots}
  <text x="${(left + w - right) / 2}" y="${h - 14}" text-anchor="middle" fill="${INK}" font-size="12" ${font}>${xmlText(xlab)}</text>
  <text x="16" y="${(top + h - bottom) / 2}" text-anchor="middle" fill="${INK}" font-size="12" ${font} transform="rotate(-90 16 ${(top + h - bottom) / 2})">${xmlText(ylab)}</text>`,
    w,
    h,
  );
}

function numericCell(cell: string | undefined, fallback: number): number {
  if (cell == null) return fallback;
  const text = cell.trim();
  if (!text || /^(na|nan|null|none)$/i.test(text)) return fallback;
  const value = Number(text);
  return Number.isFinite(value) ? value : fallback;
}

export function parseDeg(text: string): DegRow[] {
  const rows = parseTsv(text);
  const header = rows[0].map((h) => h.toLowerCase());
  const gi = header.findIndex((h) => h === "gene" || h === "gene_id" || h === "id");
  const fi = header.findIndex((h) => h.includes("log2"));
  const pi = header.findIndex((h) => h === "padj" || h === "pvalue");
  if (gi < 0 || fi < 0) throw new Error("差异表需要 gene 与 log2FC 列");
  const meanI = header.findIndex((h) => h.includes("mean"));
  const pI = header.findIndex((h) => h === "pvalue" || h === "pval");
  const padjI = header.findIndex((h) => h === "padj");
  return rows.slice(1).flatMap((r) => {
    const log2FC = numericCell(r[fi], Number.NaN);
    if (!Number.isFinite(log2FC)) return [];
    const pvalue = pI >= 0 ? numericCell(r[pI], Number.NaN) : numericCell(r[pi], 1);
    const padj = padjI >= 0 ? numericCell(r[padjI], Number.NaN) : Number.isFinite(pvalue) ? pvalue : 1;
    return [
      {
        gene: r[gi] || "",
        baseMean: meanI >= 0 ? numericCell(r[meanI], 0) : 0,
        log2FC,
        pvalue: Number.isFinite(pvalue) ? pvalue : 1,
        padj: Number.isFinite(padj) ? padj : 1,
      },
    ];
  });
}

function numberParam(value: unknown, fallback: number): number {
  const parsed = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Thresholds and the original upload name carried on a plot-agent submit. */
export function plotOptionsFromParams(params: Record<string, unknown> | undefined): VolcanoOptions & { kind?: PlotKind } {
  const source = params ?? {};
  let sourceName = "";
  const manifest = source.inputManifest;
  if (Array.isArray(manifest)) {
    const entries = manifest.filter((entry): entry is { name?: unknown; stagedPath?: unknown } => Boolean(entry) && typeof entry === "object");
    const table = entries.find((entry) => String(entry.stagedPath || "").replace(/\\/g, "/").endsWith("/table.tsv"));
    const named = table ?? entries.find((entry) => typeof entry.name === "string" && entry.name.trim());
    if (named && typeof named.name === "string") sourceName = named.name.trim();
  }
  if (!sourceName && typeof source.sourceName === "string") sourceName = source.sourceName.trim();
  const kind = source.kind === "volcano" || source.kind === "pca" || source.kind === "bar" ? source.kind : undefined;
  return {
    kind,
    sourceName: sourceName || undefined,
    title: typeof source.title === "string" ? source.title : undefined,
    padjCutoff: numberParam(source.padjCutoff ?? source.padj, 0.05),
    log2fcCutoff: numberParam(source.log2fcCutoff ?? source.absLog2Fc, 1),
    topN: numberParam(source.topN, 10),
  };
}

async function writeDelivery(outDir: string, files: Array<{ path: string; body: string | Buffer }>): Promise<void> {
  for (const file of files) {
    await mkdir(join(outDir, file.path.split("/").slice(0, -1).join("/")), { recursive: true });
    await writeFile(join(outDir, file.path), file.body);
  }
}

function barTable(labels: string[], values: number[]): string {
  return ["label\tvalue", ...labels.map((label, i) => `${label}\t${values[i]}`)].join("\n") + "\n";
}

function indexFor(kind: string, extra: string): string {
  return `# 图表索引

- \`${kind}.svg\` — ${extra}

结果表是 \`results/result.tsv\`，由输入表计算，不是占位计数。
`;
}

export async function runPlot(input: {
  kind: PlotKind;
  sourceText: string;
  outDir: string;
  title?: string;
  padjCutoff?: number;
  log2fcCutoff?: number;
  topN?: number;
  sourceName?: string;
}): Promise<{ file: string; log: string }> {
  const started = Date.now();
  await mkdir(input.outDir, { recursive: true });
  if (input.kind === "volcano") {
    const scratch = mkdtempSync(join(tmpdir(), "volcano-in-"));
    let usedFallback = false;
    try {
      const tablePath = join(scratch, "deg.tsv");
      writeFileSync(tablePath, input.sourceText);
      try {
        runMatplotlibVolcano({
          tablePath,
          outDir: input.outDir,
          title: input.title,
          padjCutoff: input.padjCutoff,
          log2fcCutoff: input.log2fcCutoff,
          topN: input.topN,
          sourceName: input.sourceName,
        });
      } catch {
        await mkdir(join(input.outDir, "figures"), { recursive: true });
        await mkdir(join(input.outDir, "results"), { recursive: true });
        writeVolcanoFallbackDelivery(input.outDir, input.sourceText, input.title, {
          padjCutoff: input.padjCutoff,
          log2fcCutoff: input.log2fcCutoff,
          sourceName: input.sourceName,
        });
        usedFallback = true;
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    const summary = readFileSync(join(input.outDir, "results", "summary.tsv"), "utf8");
    const log = `[plot] kind=volcano ms=${Date.now() - started} genes=${summaryValue(summary, "n_plotted")} up=${summaryValue(summary, "n_up")} down=${summaryValue(summary, "n_down")} ns=${summaryValue(summary, "n_ns")} capped=${summaryValue(summary, "n_padj_capped")}${usedFallback ? " renderer=svg-fallback" : ""}\n`;
    return { file: join(input.outDir, "volcano.svg"), log };
  }

  let svg: string;
  let table: string;
  let summary: string;
  if (input.kind === "bar") {
    const rows = parseTsv(input.sourceText);
    const labels = rows.slice(1).map((r) => r[0] || "");
    const values = rows.slice(1).map((r) => Math.abs(Number(r[1]) || 0));
    const shown = labels.slice(0, 40);
    svg = barSvg(shown, values.slice(0, shown.length), input.title, "bar");
    table = barTable(labels, values);
    summary = `metric\tvalue\nn_rows\t${labels.length}\nkind\tbar\ninput\t${input.sourceName || ""}\n`;
  } else if (input.kind === "pca") {
    const matrix = readMatrix(input.sourceText);
    if (matrix.colIds.length < 3 || matrix.rowIds.length < 2) {
      throw new Error("PCA 需要至少 3 个样本和 2 个基因。");
    }
    // Samples x genes, log2(x+1), same recipe as the Tianhe pca template.
    const samples = matrix.colIds.map((_, j) => matrix.values.map((row) => Math.log2(row[j] + 1)));
    const fit = pca(samples, 2);
    if (fit.scores.length < 3 || fit.variance.length < 2) throw new Error("PCA 无法分解该矩阵。");
    const pct = (i: number) => `${((fit.variance[i] || 0) * 100).toFixed(1)}%`;
    svg = pcaSvg(
      fit.scores.map((s, i) => ({ x: s[0] || 0, y: s[1] || 0, label: matrix.colIds[i] })),
      figureTitle("pca", input.title),
      `PC1 (${pct(0)} variance)`,
      `PC2 (${pct(1)} variance)`,
    );
    table =
      ["sample\tPC1\tPC2", ...matrix.colIds.map((id, i) => `${id}\t${fit.scores[i][0]}\t${fit.scores[i][1]}`)].join("\n") + "\n";
    summary =
      `metric\tvalue\nn_samples\t${matrix.colIds.length}\nn_genes\t${matrix.rowIds.length}\nvariance_pc1\t${fit.variance[0]}\nvariance_pc2\t${fit.variance[1]}\nkind\tpca\ninput\t${input.sourceName || ""}\nrenderer\tts-svg\n`;
  } else {
    throw new Error(`本地出图不支持图种「${String(input.kind)}」，请在天河执行。`);
  }
  const note = input.kind === "bar" ? "Bar chart from the bound table" : "PCA of log2(x+1), samples in PC1/PC2";
  await writeDelivery(input.outDir, [
    { path: `${input.kind}.svg`, body: svg },
    { path: `figures/${input.kind}.svg`, body: svg },
    { path: "figures/FIGURE_INDEX.md", body: indexFor(input.kind, note) },
    { path: "results/result.tsv", body: table },
    { path: "results/summary.tsv", body: summary },
  ]);
  const log = `[plot] kind=${input.kind} ms=${Date.now() - started}\n`;
  return { file: join(input.outDir, `${input.kind}.svg`), log };
}
