import { spawnSync } from "child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { mkdir, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { fileURLToPath } from "url";
import { parseTsv, type DegRow } from "@/lib/pipelines/deseq";

export type { DegRow };
import { kaplanMeier } from "@/lib/pipelines/real/stats";
import { plotPython } from "@/lib/execution/analysis-script";
import {
  figureTitle,
  publicationSvg,
  type PlotKind,
} from "@/lib/plot/captions";
import type { VolcanoOptions } from "@/lib/plot/volcano";
import { pca } from "@/lib/pipelines/real/stats";
import { readMatrix } from "@/lib/pipelines/real/tables";
import {
  blandAltmanSvg,
  boxSvg,
  coxForestSvg,
  dotplotSvg,
  heatmapSvg,
  histogramSvg,
  kmSvg,
  lollipopSvg,
  maPlotSvg,
  manhattanSvg,
  multiSeriesLineSvg,
  networkSvg,
  pieSvg,
  proportionSvg,
  radarSvg,
  ridgeSvg,
  rocSvg,
  sankeySvg,
  scatterSvg,
  trackSvg,
  treeSvg,
  upsetSvg,
  vennSvg,
  violinSvg,
  qqSvg,
  type DotPlotRow,
} from "@/lib/plot/svg-renderers";
import { isSupportedKind, plotFamily, type PlotFamily } from "@/lib/plot/kind-family";
import { renderSpecializedKind } from "@/lib/plot/structure-render";
import {
  ZS_DOWN,
  ZS_FONT,
  ZS_INK,
  ZS_NS,
  ZS_UP,
  classicAxes,
  formatTick,
  groupColor,
  niceTicks,
  publicationProvenanceJson,
  pubTitle,
  seriesColor,
} from "@/lib/plot/publication-style";

// The child worker already resolves sources from the application root. Avoid
// webpack's relative-URL wrapper, which Node's fileURLToPath cannot consume.
const PLOT_SCRIPT = join(process.cwd(), "src/lib/execution/plot_figures.py");

/** Mirror of `PLOT_KINDS` from captions.ts (typed as readonly string[] for runtime checks). */
const PLOT_KINDS_LIST = ["volcano", "ma_plot", "heatmap", "bar", "pca", "scatter", "box", "violin", "dot", "km"] as const;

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
const INK = ZS_INK;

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

function titleText(kind: PlotKind, title: string | undefined, _w: number): string {
  return pubTitle(figureTitle(kind, title));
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
      const fill = p.up ? ZS_UP : p.down ? ZS_DOWN : ZS_NS;
      return `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="2.2" fill="${fill}" opacity="0.85"/>`;
    })
    .join("");
  const xTicks = niceTicks(-maxAbsX, maxAbsX, 4).map((t) => ({ at: sx(t), label: formatTick(t) }));
  const yTicks = niceTicks(0, maxY, 4).map((t) => ({ at: sy(t), label: formatTick(t) }));
  const axes = classicAxes({
    left: pad,
    top: pad,
    right: w - pad,
    bottom: h - pad,
    xlab: "log2 fold change",
    ylab: "-log10 adjusted p",
    xTicks,
    yTicks,
  });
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
  const rows = parseTsv(sourceText).slice(1).map((r) => {
    const rawPadj = Number(r[4] ?? r[3]);
    return {
      gene: r[0] || "",
      baseMean: Number(r[1]) || 0,
      log2FC: Number(r[2]) || 0,
      pvalue: Number(r[3]) || 1,
      // `NA`/blank parses to NaN. Folding it into `1` (the old `|| 1`) turned
      // "not testable" into "not significant" and inflated every count.
      padj: Number.isFinite(rawPadj) ? rawPadj : Number.NaN,
    };
  });
  // Only testable rows are drawn and classed; the Python renderer reports the
  // rest as n_na, so the fallback has to agree or the two renderers disagree
  // about the same table.
  const plotted = rows.filter((row) => Number.isFinite(row.padj));
  const nNa = rows.length - plotted.length;
  const svg = volcanoSvgFallback(plotted, title, opts);
  const padjCut = opts.padjCutoff ?? 0.05;
  const fcCut = opts.log2fcCutoff ?? 1;
  let nUp = 0;
  let nDown = 0;
  let nNs = 0;
  for (const row of plotted) {
    if (row.padj <= padjCut && row.log2FC >= fcCut) nUp += 1;
    else if (row.padj <= padjCut && row.log2FC <= -fcCut) nDown += 1;
    else nNs += 1;
  }
  const summary =
    `metric\tvalue\nn_genes\t${rows.length}\nn_plotted\t${plotted.length}\nn_up\t${nUp}\nn_down\t${nDown}\nn_ns\t${nNs}\nn_na\t${nNa}\nn_padj_capped\t0\nkind\tvolcano\ninput\t${opts.sourceName || ""}\nrenderer\tsvg-fallback\n`;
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
      return `<rect x="${x}" y="${y}" width="${Math.max(8, bw - 16)}" height="${bh}" fill="${ZS_DOWN}"/>
        <text x="${x + (bw - 16) / 2}" y="${h - pad + 16}" text-anchor="middle" fill="${INK}" font-size="10" font-family="${ZS_FONT}">${xmlText(lab)}</text>`;
    })
    .join("");
  return svgWrap(`${titleText(kind, title, w)}${classicAxes({ left: pad, top: pad, right: w - pad, bottom: h - pad, ylab: "value" })}${bars}`);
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
  const xTicks = niceTicks(x0, x1).map((t) => ({ at: sx(t), label: formatTick(t) }));
  const yTicks = niceTicks(y0, y1).map((t) => ({ at: sy(t), label: formatTick(t) }));
  const dots = points
    .map(
      (p) =>
        `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="4" fill="${ZS_DOWN}" opacity="0.9"><title>${xmlText(p.label)}</title></circle>`,
    )
    .join("");
  return svgWrap(
    `${pubTitle(title, left)}
  ${classicAxes({ left, top, right: w - right, bottom: h - bottom, xlab, ylab, xTicks, yTicks })}
  ${dots}`,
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
  const kind = (PLOT_KINDS_LIST as readonly string[]).includes(String(source.kind)) ? (source.kind as PlotKind) : undefined;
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
- \`${kind}.provenance.json\` — Okabe–Ito，DejaVu Sans，印刷尺寸，450 dpi 栅格目标

结果表是 \`results/result.tsv\`，由输入表计算，不是占位计数。
`;
}

// ---------- New PlotKind parsers (used by runPlot dispatch) ----------

type MatrixTable = { rowLabels: string[]; colLabels: string[]; values: number[][] };

function parseWideMatrix(text: string): MatrixTable {
  const rows = parseTsv(text);
  if (rows.length < 2) return { rowLabels: [], colLabels: [], values: [] };
  const header = rows[0];
  const colLabels = header.slice(1);
  const rowLabels: string[] = [];
  const values: number[][] = [];
  for (const row of rows.slice(1)) {
    rowLabels.push(row[0] || "");
    values.push(colLabels.map((_, j) => numericCell(row[j + 1], Number.NaN)));
  }
  return { rowLabels, colLabels, values };
}

type EmbeddingRow = { id: string; x: number; y: number; group: string };

function parseEmbedding(text: string): EmbeddingRow[] {
  const rows = parseTsv(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((c) => c.trim().toLowerCase());
  const idIdx = header.findIndex((c) => c === "id" || c === "cell" || c === "sample" || c === "name");
  const xIdx = header.findIndex((c) => c === "x" || c === "umap_1" || c === "tsne_1" || c === "pc1" || c === "dim_1");
  const yIdx = header.findIndex((c) => c === "y" || c === "umap_2" || c === "tsne_2" || c === "pc2" || c === "dim_2");
  const gIdx = header.findIndex((c) => c === "group" || c === "cluster" || c === "label" || c === "cell_type");
  if (idIdx < 0 || xIdx < 0 || yIdx < 0) return [];
  return rows.slice(1)
    .map((r) => ({
      id: r[idIdx] || "",
      x: numericCell(r[xIdx], Number.NaN),
      y: numericCell(r[yIdx], Number.NaN),
      group: gIdx >= 0 ? r[gIdx] || "" : "",
    }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
}

type GroupedValues = { name: string; values: number[] };

/** Long format header is `group, value`. Wide format transposes rows × cols to one row per value. */
function parseLongOrWideGroups(text: string): GroupedValues[] {
  const rows = parseTsv(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((c) => c.trim().toLowerCase());
  const long = header[0] === "group" && header.includes("value");
  if (long) {
    const map = new Map<string, number[]>();
    const vi = header.indexOf("value");
    for (const r of rows.slice(1)) {
      const v = numericCell(r[vi], Number.NaN);
      if (!Number.isFinite(v)) continue;
      const name = r[0] || "";
      const arr = map.get(name) ?? [];
      arr.push(v);
      map.set(name, arr);
    }
    return [...map.entries()].map(([name, values]) => ({ name, values }));
  }
  const groups = header.slice(1);
  const buckets: Record<string, number[]> = {};
  for (const g of groups) buckets[g] = [];
  for (const r of rows.slice(1)) {
    for (let j = 1; j < r.length; j += 1) {
      const g = groups[j - 1];
      if (!g) continue;
      const v = numericCell(r[j], Number.NaN);
      if (!Number.isFinite(v)) continue;
      buckets[g].push(v);
    }
  }
  return groups.map((name) => ({ name, values: buckets[name] ?? [] }));
}

type SurvivalRow = { time: number; event: number; group: string };

function parseSurvival(text: string): SurvivalRow[] {
  const rows = parseTsv(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((c) => c.trim().toLowerCase());
  const tIdx = header.findIndex((c) => c === "time" || c === "os" || c === "pfs" || c === "days");
  const eIdx = header.findIndex((c) => c === "event" || c === "status" || c === "death");
  const gIdx = header.findIndex((c) => c === "group" || c === "arm" || c === "stratum");
  if (tIdx < 0 || eIdx < 0 || gIdx < 0) return [];
  return rows.slice(1)
    .map((r) => ({
      time: numericCell(r[tIdx], Number.NaN),
      event: numericCell(r[eIdx], Number.NaN),
      group: r[gIdx] || "",
    }))
    .filter((p) => Number.isFinite(p.time) && Number.isFinite(p.event));
}

function parseEnrichment(text: string): DotPlotRow[] {
  const rows = parseTsv(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((c) => c.trim().toLowerCase());
  const lIdx = header.findIndex((c) => c === "label" || c === "pathway" || c === "term" || c === "name");
  const rIdx = header.findIndex((c) => c === "ratio" || c === "gene_ratio" || c === "genes_ratio");
  const pIdx = header.findIndex((c) => c === "neglog" || c === "neg_log" || c === "neg_log_p" || c.includes("log"));
  const cIdx = header.findIndex((c) => c === "count" || c === "n" || c === "size");
  if (lIdx < 0 || rIdx < 0) return [];
  return rows.slice(1)
    .map((r) => ({
      label: r[lIdx] || "",
      ratio: numericCell(r[rIdx], 0),
      negLog: pIdx >= 0 ? numericCell(r[pIdx], 0) : 0,
      count: cIdx >= 0 ? numericCell(r[cIdx], 0) : 0,
    }))
    .filter((p) => p.label);
}

/** Deterministic palette index so a re-render of the same group order paints the same colour. */
function colorForGroup(name: string): string {
  return groupColor(name);
}

// ---------- runPlot dispatcher ----------

/** Shared input contract for every per-kind / per-family runner. */
type RunPlotInput = {
  kind: PlotKind;
  sourceText: string;
  outDir: string;
  title?: string;
  padjCutoff?: number;
  log2fcCutoff?: number;
  topN?: number;
  sourceName?: string;
};

export async function runPlot(input: RunPlotInput): Promise<{ file: string; log: string }> {
  const started = Date.now();
  // Anti-substitution guard: an unregistered kind would otherwise fall through
  // the family dispatcher to a generic bar chart. Fail loudly instead of
  // delivering a different figure than the one the user confirmed.
  if (!isSupportedKind(input.kind)) {
    throw new Error(`本地出图不支持图种「${String(input.kind)}」，请在天河执行。`);
  }
  await mkdir(input.outDir, { recursive: true });
  if (input.kind === "volcano") return await runVolcanoPath(input, started);
  if (input.kind === "ma_plot") return runMaPlotPath(input, started);
  if (input.kind === "heatmap") return runHeatmapPath(input, started);
  if (input.kind === "bar" || input.kind === "pca") return runBarOrPcaPath(input, started);
  if (input.kind === "scatter") return runScatterPath(input, started);
  if (input.kind === "box") return runBoxPath(input, started);
  if (input.kind === "violin") return runViolinPath(input, started);
  if (input.kind === "dot") return runDotPath(input, started);
  if (input.kind === "km") return runKmPath(input, started);
  // Family-based dispatch covers every other kind mapped via `plotFamily`.
  return runFamilyPath(input, started);
}

// Family dispatch parametrises parsing/rendering for the 245 kinds that flow
// through `plotFamily()`. Each kind is routed to a parametric SVG renderer so
// the runPlot surface stays compact.
async function runFamilyPath(
  input: RunPlotInput,
  started: number,
): Promise<{ file: string; log: string }> {
  const family = plotFamily(input.kind);
  const title = figureTitle(input.kind, input.title);
  const sourceName = input.sourceName || "";
  const noteMap: Record<PlotFamily, string> = {
    bar: "Bar/variant chart", line: "Multi-series line chart", scatter: "Embedding scatter",
    distribution: "Distribution/density", heatmap: "Heatmap of the top variable rows", lollipop: "Lollipop / rank plot",
    set: "Set-overlap diagram", track: "Genomic-style track", network: "Network graph", tree: "Hierarchical layout",
    radial: "Radial / polar chart", sankey: "Sankey flow", survival: "Survival curve", gwas: "GWAS-style summary",
    composition: "Composition / proportion", diagnostic: "Model diagnostic curve", clinical: "Clinical effect-size chart",
    spc: "Statistical process control", spatial: "Spatial transcriptomic figure", matrix: "Matrix layout",
    scatter3d: "3D scatter", molecule: "Specialized 3D figure", msa: "Multiple alignment row",
    atomic3d: "Atomic 3D placeholder", phylo: "Phylogenetic tree", ridge: "Ridge plot", histogram: "Histogram", kde2d: "2D KDE",
  };
  let rendered: FamilyRenderResult;
  try {
    if (family === "survival" && !/forest|cox_/.test(input.kind)) {
      return runKmPath({ ...input, title }, started);
    }
    rendered = FAMILY_RENDERERS[family]({ input, title, sourceName, indexNote: noteMap[family] });
  } catch (e) {
    throw new Error("render " + input.kind + " (" + family + ") failed: " + (e instanceof Error ? e.message : String(e)));
  }
  await writeKind({ kind: input.kind, outDir: input.outDir, title: input.title, sourceName: input.sourceName }, input.kind, rendered.svg, rendered.indexNote, rendered.table, rendered.summary, started);
  return { file: join(input.outDir, input.kind + ".svg"), log: "[plot] kind=" + input.kind + " family=" + family + " ms=" + (Date.now() - started) + "\n" };
}

type FamilyRenderContext = { input: RunPlotInput; title: string; sourceName: string; indexNote: string };
type FamilyRenderResult = { svg: string; table: string; summary: string; indexNote: string };
type FamilyRenderer = (context: FamilyRenderContext) => FamilyRenderResult;
const FAMILY_RENDERERS: Record<PlotFamily, FamilyRenderer> = {
  bar: renderFamilyBar,
  line: renderFamilyLine,
  scatter: renderFamilyScatter,
  distribution: renderFamilyDistribution,
  ridge: renderFamilyRidge,
  histogram: renderFamilyDistribution,
  kde2d: renderFamilyKde2d,
  heatmap: renderFamilyHeatmap,
  lollipop: renderFamilyLollipop,
  tree: renderFamilyTree,
  track: renderFamilyTrack,
  network: renderFamilyNetwork,
  set: renderFamilySet,
  sankey: renderFamilySankey,
  composition: renderFamilyComposition,
  radial: renderFamilyRadial,
  survival: renderFamilySurvival,
  diagnostic: renderFamilyDiagnostic,
  clinical: renderFamilyClinical,
  spc: renderFamilySpc,
  spatial: renderFamilySpatial,
  matrix: renderFamilyMatrix,
  gwas: renderFamilyGwas,
  molecule: renderFamilySpecialized3d, atomic3d: renderFamilySpecialized3d,
  scatter3d: renderFamilyFallback, phylo: renderFamilyFallback, msa: renderFamilyFallback,
};

function renderFamilyBar({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  let summary: string;
  if (input.kind === "wordcloud" || input.kind === "tagcloud") {
    const rendered = renderSpecializedKind(input.kind, input.sourceText, title);
    svg = rendered.svg;
    table = rendered.table;
    summary = summaryBlock({ ...rendered.metrics, kind: input.kind, input: sourceName });
    indexNote = rendered.indexNote;
    return { svg, table, summary, indexNote };
  }
  // Supports bar / stacked_bar / proportion / ranked_table / waterfall / f2 / fst / cox_coef / ...
  const rows = parseTsv(input.sourceText);
  let labels: string[];
  let values: number[];
  if (rows[0]?.length >= 2 && /^(label|name|gene|term|path)$/i.test(rows[0][0])) {
    labels = rows.slice(1).map((r) => r[0] || "");
    values = rows.slice(1).map((r) => Number(r[1]) || 0);
  } else {
    labels = rows[0]?.slice(1) || [];
    values = (labels || []).map((_, j) => {
      const col = rows.slice(1).map((r) => Number(r[j + 1]) || 0);
      return col.reduce((a, b) => a + b, 0) / Math.max(1, col.length);
    });
  }
  const shown = labels.slice(0, 40);
  svg = barSvg(shown, values.slice(0, shown.length), title, "bar");
  table = ["label\tvalue", ...labels.map((l, i) => `${l}\t${values[i]}`)].join("\n") + "\n";
  summary = summaryBlock({ n_rows: labels.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyLine({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  // Multi-series line: header row with sample IDs, rows = series.
  const rows = parseTsv(input.sourceText);
  const xLabels = rows[0]?.slice(1) || [];
  const series = rows.slice(1).map((row) => ({
    name: row[0] || "",
    values: xLabels.map((_, j) => Number(row[j + 1]) || Number.NaN),
  })).filter((s) => Number.isFinite((s.values.filter(Number.isFinite) || [0])[0] || 0) || s.values.some((v) => Number.isFinite(v)));
  svg = multiSeriesLineSvg(series, xLabels.map((l) => String(l)), title);
  table = ["series\t" + xLabels.join("\t"), ...series.map((s) => s.name + "\t" + s.values.join("\t"))].join("\n") + "\n";
  const summary = summaryBlock({ n_series: series.length, n_points: xLabels.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyScatter({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const points = parseEmbedding(input.sourceText);
  if (!points.length) throw new Error("scatter needs id/x/y (+ optional group)");
  const groups = [...new Set(points.map((p) => p.group || ""))].filter(Boolean);
  const pointsForSvg = points.map((p) => ({
    x: p.x,
    y: p.y,
    color: colorForGroup(p.group || "NA"),
    label: p.id,
  }));
  const firstId = points[0]?.id || "";
  const axis = /tsne|t-SNE/i.test(firstId) ? "t-SNE" : /umap|UMAP/i.test(firstId) ? "UMAP" : /phate|PHATE/i.test(firstId) ? "PHATE" : /pcoa|PCoA/i.test(firstId) ? "PCoA" : "dim";
  svg = scatterSvg(pointsForSvg, title, `${axis}_1`, `${axis}_2`);
  table = ["id\tx\ty\tgroup", ...points.map((p) => `${p.id}\t${p.x}\t${p.y}\t${p.group}`)].join("\n") + "\n";
  const summary = summaryBlock({ n_points: points.length, n_groups: groups.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyDistribution({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const rows = parseTsv(input.sourceText);
  const samples: number[] = [];
  for (const r of rows.slice(1)) {
    const v = Number(r[1] ?? r[0]);
    if (Number.isFinite(v)) samples.push(v);
  }
  svg = histogramSvg(samples, "histogram", 30, "value", title);
  table = rows.length ? rows.join("\n") + "\n" : "value\n";
  const summary = summaryBlock({ n: samples.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyRidge({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const groups = parseLongOrWideGroups(input.sourceText);
  svg = ridgeSvg(groups, title);
  table = ["group\tvalue", ...groups.flatMap((g) => g.values.map((v) => `${g.name}\t${v}`))].join("\n") + "\n";
  const summary = summaryBlock({ n_groups: groups.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyKde2d({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  // Treat as scatter fallback: keep API consistent with family.
  const points = parseEmbedding(input.sourceText);
  svg = scatterSvg(points.map((p) => ({ x: p.x, y: p.y, color: colorForGroup(p.group || "NA") })), title, "x", "y");
  table = ["x\ty", ...points.map((p) => `${p.x}\t${p.y}`)].join("\n") + "\n";
  const summary = summaryBlock({ n: points.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyHeatmap({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const matrix = parseWideMatrix(input.sourceText);
  if (!matrix.rowLabels.length) throw new Error("heatmap needs wide matrix");
  const rowKeep = Math.min(60, matrix.rowLabels.length);
  const variance = matrix.values.map((row) => {
    const finite = row.filter((v) => Number.isFinite(v));
    if (finite.length < 2) return -Infinity;
    const m = finite.reduce((a, b) => a + b, 0) / finite.length;
    return finite.reduce((a, b) => a + (b - m) ** 2, 0);
  });
  const order = variance.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v).slice(0, rowKeep).map((x) => x.i);
  const subRows = order.map((i) => matrix.rowLabels[i]);
  const subMat = order.map((i) => matrix.values[i]);
  const z = subMat.map((row) => {
    const finite = row.filter((v) => Number.isFinite(v));
    if (finite.length < 2) return row.map(() => 0);
    const m = finite.reduce((a, b) => a + b, 0) / finite.length;
    const sd = Math.sqrt(finite.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, finite.length - 1)) || 1;
    return row.map((v) => (Number.isFinite(v) ? (v - m) / sd : 0));
  });
  svg = heatmapSvg(subRows, matrix.colLabels, z, title);
  table = ["row\t" + matrix.colLabels.join("\t"), ...subRows.map((r, i) => `${r}\t${subMat[i].map((v) => (Number.isFinite(v) ? v.toFixed(4) : "NA")).join("\t")}`)].join("\n") + "\n";
  const summary = summaryBlock({ n_rows: matrix.rowLabels.length, n_samples: matrix.colLabels.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyLollipop({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const rows = parseTsv(input.sourceText);
  const items: Array<{ label: string; value: number }> = [];
  if (rows[0] && (rows[0][0] === "label" || rows[0][0] === "gene" || rows[0][0] === "term")) {
    for (const r of rows.slice(1)) {
      const v = Number(r[2] ?? r[1]);
      if (Number.isFinite(v)) items.push({ label: r[0], value: v });
    }
  } else {
    for (const r of rows.slice(1)) {
      const v = Number(r[1]);
      if (Number.isFinite(v)) items.push({ label: r[0] || "", value: v });
    }
  }
  const sorted = items.sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 40);
  svg = lollipopSvg(sorted, title);
  table = ["label\tvalue", ...sorted.map((it) => `${it.label}\t${it.value}`)].join("\n") + "\n";
  const summary = summaryBlock({ n: items.length, topN: sorted.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyTree({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const rows = parseTsv(input.sourceText);
  const nodes: Array<{ id: string; parent?: string }> = [];
  const labelById: Record<string, string> = {};
  if (rows[0] && (rows[0][0] === "id" || rows[0][0] === "taxon")) {
    const pi = rows[0].findIndex((c) => /^parent$/i.test(c));
    const li = rows[0].findIndex((c) => /^label$/i.test(c));
    for (const r of rows.slice(1)) {
      const id = r[0] || "";
      const parent = pi >= 0 ? r[pi] || undefined : undefined;
      nodes.push({ id, parent });
      if (li >= 0) labelById[id] = r[li] || id;
      else labelById[id] = id;
    }
  } else {
    for (const r of rows.slice(1)) {
      if (!r[0]) continue;
      nodes.push({ id: r[0], parent: r[1] || undefined });
      labelById[r[0]] = r[0];
    }
  }
  svg = treeSvg(nodes.map((n) => ({ id: n.id, parent: n.parent, label: labelById[n.id] })), title);
  table = ["id\tparent", ...nodes.map((n) => `${n.id}\t${n.parent || ""}`)].join("\n") + "\n";
  const summary = summaryBlock({ n_nodes: nodes.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyTrack({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const rows = parseTsv(input.sourceText);
  const items: Array<{ chrom?: string; start: number; end: number; score: number }> = [];
  if (rows[0] && rows[0].length >= 4) {
    const ci = rows[0].findIndex((c) => /chrom/.test(c));
    const si = rows[0].findIndex((c) => /start|from/.test(c));
    const ei = rows[0].findIndex((c) => /end|to|stop/.test(c));
    const vi = rows[0].findIndex((c) => /score|value|signal/.test(c));
    for (const r of rows.slice(1)) {
      const start = Number(r[si >= 0 ? si : 1]);
      const end = Number(r[ei >= 0 ? ei : 2]);
      const score = Number(r[vi >= 0 ? vi : 3]) || 0;
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
        items.push({ chrom: ci >= 0 ? r[ci] || "" : "", start, end, score });
      }
    }
  }
  svg = trackSvg(items, title);
  table = ["start\tend\tscore", ...items.map((it) => `${it.start}\t${it.end}\t${it.score}`)].join("\n") + "\n";
  const summary = summaryBlock({ n: items.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyNetwork({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const rows = parseTsv(input.sourceText);
  const nodes = new Set<string>();
  const edges: Array<{ from: string; to: string; weight?: number }> = [];
  if (rows[0] && (rows[0][0] === "from" || rows[0][0] === "source")) {
    for (const r of rows.slice(1)) {
      if (r[0]) { nodes.add(r[0]); edges.push({ from: r[0], to: r[1], weight: Number(r[2]) || 1 }); }
      if (r[1]) nodes.add(r[1]);
    }
  } else {
    for (const r of rows.slice(1)) {
      if (r[0] && r[1]) {
        nodes.add(r[0]);
        nodes.add(r[1]);
        edges.push({ from: r[0], to: r[1], weight: Number(r[2]) || 1 });
      }
    }
  }
  svg = networkSvg([...nodes].map((id) => ({ id })), edges, title);
  table = ["from\tto\tweight", ...edges.map((e) => `${e.from}\t${e.to}\t${e.weight || 1}`)].join("\n") + "\n";
  const summary = summaryBlock({ n_nodes: nodes.size, n_edges: edges.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilySet({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  // Supports venn (set membership table), euler, set heatmap, network set, sankey set, etc.
  const rows = parseTsv(input.sourceText);
  const setNames = rows[0]?.slice(1).filter(Boolean) || [];
  const items: Array<{ id: string; sets: Record<string, number> }> = rows.slice(1)
    .filter((r) => r[0])
    .map((r) => {
      const sets: Record<string, number> = {};
      setNames.forEach((s, j) => {
        sets[s] = Number(r[j + 1]) ? 1 : 0;
      });
      return { id: r[0], sets };
    });
  // Choose renderer by kind keyword.
  if (/venn|euler/i.test(input.kind)) {
    const counts = setNames.map((s) => items.filter((r) => r.sets[s]).length);
    const overlaps: Array<[string, string, number]> = [];
    for (let i = 0; i < setNames.length; i += 1) {
      for (let j = i + 1; j < setNames.length; j += 1) {
        const n = items.filter((r) => r.sets[setNames[i]] && r.sets[setNames[j]]).length;
        if (n) overlaps.push([setNames[i], setNames[j], n]);
      }
    }
    svg = vennSvg(setNames.slice(0, 3).map((s, i) => ({ name: s, size: counts[i] })), overlaps, title);
  } else {
    svg = upsetSvg(items.slice(0, 200), title);
  }
  table = ["id\t" + setNames.join("\t"), ...items.map((it) => `${it.id}\t${setNames.map((s) => it.sets[s] || 0).join("\t")}`)].join("\n") + "\n";
  const summary = summaryBlock({ n_items: items.length, n_sets: setNames.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilySankey({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const rows = parseTsv(input.sourceText);
  const nodeLayer: Record<string, number> = {};
  const links: Array<{ from: string; to: string; weight: number }> = [];
  if (rows[0] && (rows[0][0] === "from" || rows[0][0] === "source")) {
    for (const r of rows.slice(1)) {
      if (!r[0] || !r[1]) continue;
      const fromLayer = Number(r[3]) || 0;
      const toLayer = Number(r[4]) || fromLayer + 1;
      links.push({ from: r[0], to: r[1], weight: Number(r[2]) || 1 });
      if (!(r[0] in nodeLayer) || nodeLayer[r[0]] > fromLayer) nodeLayer[r[0]] = fromLayer;
      if (!(r[1] in nodeLayer) || nodeLayer[r[1]] > toLayer) nodeLayer[r[1]] = toLayer;
    }
  }
  const nodes = Object.keys(nodeLayer).map((id) => ({ id, layer: nodeLayer[id] }));
  svg = sankeySvg(nodes, links, title);
  table = ["from\tto\tweight\tfromLayer\ttoLayer", ...links.map((l) => `${l.from}\t${l.to}\t${l.weight}\t${nodeLayer[l.from] ?? 0}\t${nodeLayer[l.to] ?? 0}`)].join("\n") + "\n";
  const summary = summaryBlock({ n_nodes: nodes.length, n_links: links.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyComposition({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  let summary: string;
  const rows = parseTsv(input.sourceText);
  if (rows[0] && (rows[0][0] === "label" || rows[0][0] === "name" || rows[0][0] === "sample")) {
    const groups: string[] = [];
    for (let j = 1; j < rows[0].length; j += 1) if (rows[0][j]) groups.push(rows[0][j]);
    const items: Array<{ label: string; parts: Record<string, number> }> = rows.slice(1)
      .filter((r) => r[0])
      .map((r) => {
        const parts: Record<string, number> = {};
        groups.forEach((g, j) => { parts[g] = Number(r[j + 1]) || 0; });
        return { label: r[0], parts };
      });
    svg = proportionSvg(items.slice(0, 30), title);
    table = ["sample\t" + groups.join("\t"), ...items.map((it) => `${it.label}\t${groups.map((g) => it.parts[g]).join("\t")}`)].join("\n") + "\n";
    summary = summaryBlock({ n_samples: items.length, n_groups: groups.length, kind: input.kind, input: sourceName });
  } else {
    // Treat as pie/doughnut: rows = (label, value)
    const items: Array<{ label: string; value: number }> = rows.slice(1)
      .filter((r) => r[0])
      .map((r) => ({ label: r[0], value: Number(r[1]) || 0 }));
    svg = pieSvg(items, title, /doughnut|waffle/.test(input.kind) ? 70 : 0);
    table = ["label\tvalue", ...items.map((it) => `${it.label}\t${it.value}`)].join("\n") + "\n";
    summary = summaryBlock({ n: items.length, kind: input.kind, input: sourceName });
  }
  return { svg, table, summary, indexNote };
}

function renderFamilyRadial({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  let summary: string;
  const rows = parseTsv(input.sourceText);
  if (/radar/i.test(input.kind)) {
    const axes = rows[0]?.slice(1) || [];
    const series = rows.slice(1).map((r) => ({
      name: r[0] || "",
      values: axes.map((_, j) => Number(r[j + 1]) || 0),
    }));
    svg = radarSvg(axes, series, title);
    table = ["series\t" + axes.join("\t"), ...series.map((s) => s.name + "\t" + s.values.join("\t"))].join("\n") + "\n";
    summary = summaryBlock({ n_axes: axes.length, n_series: series.length, kind: input.kind, input: sourceName });
  } else {
    // polar_bar / pie / doughnut / waffle / circular_bar
    const items: Array<{ label: string; value: number }> = rows.slice(1)
      .filter((r) => r[0])
      .map((r) => ({ label: r[0], value: Number(r[1]) || 0 }));
    svg = pieSvg(items, title, /doughnut|waffle|circular/.test(input.kind) ? 70 : 0);
    table = ["label\tvalue", ...items.map((it) => `${it.label}\t${it.value}`)].join("\n") + "\n";
    summary = summaryBlock({ n: items.length, kind: input.kind, input: sourceName });
  }
  return { svg, table, summary, indexNote };
}

function renderFamilySurvival({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const rows = parseTsv(input.sourceText);
    const items: Array<{ label: string; hr: number; lower: number; upper: number }> = rows.slice(1)
      .filter((r) => r[0])
      .map((r) => ({ label: r[0], hr: Number(r[1]) || 1, lower: Number(r[2]) || Number(r[1]) * 0.7, upper: Number(r[3]) || Number(r[1]) * 1.3 }));
    svg = coxForestSvg(items, title);
    table = ["label\thr\tlower\tupper", ...items.map((it) => `${it.label}\t${it.hr}\t${it.lower}\t${it.upper}`)].join("\n") + "\n";
    const summary = summaryBlock({ n: items.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyDiagnostic({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  let summary: string;
  const rows = parseTsv(input.sourceText);
  if (/^roc/.test(input.kind)) {
    const points = rows.slice(1).filter((r) => r[0] && r[1]).map((r) => ({ fpr: Number(r[0]) || 0, tpr: Number(r[1]) || 0 }));
    // Quick trapezoid AUC.
    let auc = 0;
    for (let i = 1; i < points.length; i += 1) auc += Math.abs(points[i - 1].fpr - points[i].fpr) * (points[i - 1].tpr + points[i].tpr) / 2;
    svg = rocSvg(points, auc, title);
    table = ["fpr\ttpr", ...points.map((p) => `${p.fpr}\t${p.tpr}`)].join("\n") + "\n";
    summary = summaryBlock({ n: points.length, auc: auc.toFixed(3), kind: input.kind, input: sourceName });
  } else if (/bland/i.test(input.kind)) {
    const points = rows.slice(1).filter((r) => r[0] && r[1]).map((r) => ({ mean: Number(r[0]) || 0, diff: Number(r[1]) || 0 }));
    const diffs = points.map((p) => p.diff);
    const mean = diffs.reduce((a, b) => a + b, 0) / Math.max(1, diffs.length);
    const sd = Math.sqrt(diffs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, diffs.length - 1));
    svg = blandAltmanSvg(points, { mean, low: mean - 1.96 * sd, high: mean + 1.96 * sd }, title);
    table = ["mean\tdiff", ...points.map((p) => `${p.mean}\t${p.diff}`)].join("\n") + "\n";
    summary = summaryBlock({ n: points.length, mean: mean.toFixed(3), sd: sd.toFixed(3), kind: input.kind, input: sourceName });
  } else if (/qq|resid/i.test(input.kind)) {
    const values = rows.slice(1).map((r) => Number(r[1] ?? r[0])).filter((v) => Number.isFinite(v));
    svg = qqSvg(values);
    table = ["sample\tresidual", ...values.map((v, i) => `${i + 1}\t${v}`)].join("\n") + "\n";
    summary = summaryBlock({ n: values.length, kind: input.kind, input: sourceName });
  } else {
    // PR / calibration / lift / gain / decision_curve: render as multi-series line.
    const seriesHead = rows[0]?.slice(1) || [];
    const series = rows.slice(1).map((r) => ({ name: r[0] || "", values: seriesHead.map((_, j) => Number(r[j + 1]) || Number.NaN) }));
    svg = multiSeriesLineSvg(series, seriesHead.map(String), title);
    table = ["series\t" + seriesHead.join("\t"), ...series.map((s) => s.name + "\t" + s.values.join("\t"))].join("\n") + "\n";
    summary = summaryBlock({ n_series: series.length, kind: input.kind, input: sourceName });
  }
  return { svg, table, summary, indexNote };
}

function renderFamilyClinical({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const rows = parseTsv(input.sourceText);
  const items: Array<{ label: string; value: number }> = rows.slice(1)
    .filter((r) => r[0])
    .map((r) => ({ label: r[0], value: Number(r[1]) || 0 }));
  const sorted = items.sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 40);
  svg = lollipopSvg(sorted, title);
  table = ["label\tvalue", ...sorted.map((it) => `${it.label}\t${it.value}`)].join("\n") + "\n";
  const summary = summaryBlock({ n: items.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilySpc({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const rows = parseTsv(input.sourceText);
  const values = rows.slice(1).map((r) => Number(r[1] ?? r[0])).filter((v) => Number.isFinite(v));
  svg = multiSeriesLineSvg([{ name: "value", values }], values.map((_, i) => `${i + 1}`), title);
  table = ["i\tvalue", ...values.map((v, i) => `${i + 1}\t${v}`)].join("\n") + "\n";
  const summary = summaryBlock({ n: values.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilySpatial({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  // Spatial family defaults to scatter.
  const points = parseEmbedding(input.sourceText);
  const groups = [...new Set(points.map((p) => p.group || ""))].filter(Boolean);
  const pointsForSvg = points.map((p) => ({
    x: p.x,
    y: p.y,
    color: colorForGroup(p.group || "NA"),
    label: p.id,
  }));
  svg = scatterSvg(pointsForSvg, title, "x", "y");
  table = ["id\tx\ty\tgroup", ...points.map((p) => `${p.id}\t${p.x}\t${p.y}\t${p.group}`)].join("\n") + "\n";
  const summary = summaryBlock({ n: points.length, n_groups: groups.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyMatrix({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const matrix = parseWideMatrix(input.sourceText);
  const rowKeep = Math.min(60, matrix.rowLabels.length);
  const variance = matrix.values.map((row) => {
    const finite = row.filter((v) => Number.isFinite(v));
    if (finite.length < 2) return -Infinity;
    const m = finite.reduce((a, b) => a + b, 0) / finite.length;
    return finite.reduce((a, b) => a + (b - m) ** 2, 0);
  });
  const order = variance.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v).slice(0, rowKeep).map((x) => x.i);
  const subRows = order.map((i) => matrix.rowLabels[i]);
  const subMat = order.map((i) => matrix.values[i]);
  const z = subMat.map((row) => {
    const finite = row.filter((v) => Number.isFinite(v));
    if (finite.length < 2) return row.map(() => 0);
    const m = finite.reduce((a, b) => a + b, 0) / finite.length;
    const sd = Math.sqrt(finite.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, finite.length - 1)) || 1;
    return row.map((v) => (Number.isFinite(v) ? (v - m) / sd : 0));
  });
  svg = heatmapSvg(subRows, matrix.colLabels, z, title);
  table = ["row\t" + matrix.colLabels.join("\t"), ...subRows.map((r, i) => `${r}\t${subMat[i].map((v) => (Number.isFinite(v) ? v.toFixed(4) : "NA")).join("\t")}`)].join("\n") + "\n";
  const summary = summaryBlock({ n_rows: matrix.rowLabels.length, n_samples: matrix.colLabels.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilyGwas({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  // manhattan / gwas_plot / snp_density: chrom, pos, neglog (or p).
  const rows = parseTsv(input.sourceText);
  const points: Array<{ chrom: string; pos: number; neglog: number; label?: string }> = [];
  if (rows[0] && rows[0].length >= 3) {
    const ci = rows[0].findIndex((c) => /chrom|chr/i.test(c));
    const pi = rows[0].findIndex((c) => /pos|bp|start/i.test(c));
    const vi = rows[0].findIndex((c) => /neglog|-log|^p$|pvalue|p_val/i.test(c));
    for (const r of rows.slice(1)) {
      const chrom = (ci >= 0 ? r[ci] : r[0]) || "";
      const pos = Number(pi >= 0 ? r[pi] : r[1]);
      let neglog = Number(vi >= 0 ? r[vi] : r[2]);
      if (!Number.isFinite(neglog)) continue;
      // raw p-value → -log10(p)
      if (Number.isFinite(neglog) && neglog >= 0 && neglog <= 1) neglog = -Math.log10(Math.max(1e-300, neglog));
      if (Number.isFinite(pos) && Number.isFinite(neglog)) points.push({ chrom, pos, neglog });
    }
  }
  if (!points.length) {
    throw new Error(`gwas family needs chrom/pos/neglog (or p) columns for ${input.kind}`);
  }
  svg = manhattanSvg(points, title);
  table = ["chrom\tpos\tneglog", ...points.slice(0, 500).map((p) => `${p.chrom}\t${p.pos}\t${p.neglog.toFixed(3)}`)].join("\n") + "\n";
  const maxNeg = Math.max(...points.map((p) => p.neglog));
  const summary = summaryBlock({ n_snps: points.length, max_neglog: maxNeg.toFixed(2), kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function renderFamilySpecialized3d({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const rendered = renderSpecializedKind(input.kind, input.sourceText, title);
  svg = rendered.svg;
  table = rendered.table;
  const summary = summaryBlock({ ...rendered.metrics, kind: input.kind, input: sourceName });
  indexNote = rendered.indexNote;
  return { svg, table, summary, indexNote };
}

function renderFamilyFallback({ input, title, sourceName, indexNote }: FamilyRenderContext): FamilyRenderResult {
  let svg = "";
  let table = "";
  const points = parseEmbedding(input.sourceText);
  const pointsForSvg = points.map((p) => ({
    x: p.x,
    y: p.y,
    color: colorForGroup(p.group || "NA"),
    label: p.id,
  }));
  svg = scatterSvg(pointsForSvg, title, "x", "y");
  table = ["x\ty\tid", ...points.map((p) => `${p.x}\t${p.y}\t${p.id || ""}`)].join("\n") + "\n";
  const summary = summaryBlock({ n: points.length, kind: input.kind, input: sourceName });
  return { svg, table, summary, indexNote };
}

function summaryBlock(metrics: Record<string, string | number>): string {
  return ["metric\tvalue", ...Object.entries(metrics).map(([k, v]) => `${k}\t${v}`)].join("\n") + "\n";
}

// ---------- Per-kind runners ----------

async function runVolcanoPath(
  input: RunPlotInput,
  started: number,
): Promise<{ file: string; log: string }> {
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
    } catch (error) {
      // Why the matplotlib renderer bailed is otherwise invisible: the fallback
      // swallows it and only the `renderer=svg-fallback` note survives. Opt in to
      // the reason when diagnosing a host whose figures silently degraded.
      if (process.env.BIOMNI_PLOT_FALLBACK_DEBUG) console.error("[plot] volcano fallback:", error);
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
  const volcanoSvgText = readFileSync(join(input.outDir, "volcano.svg"), "utf8");
  const volcanoProv = publicationProvenanceJson("volcano", volcanoSvgText);
  writeFileSync(join(input.outDir, "volcano.provenance.json"), volcanoProv);
  writeFileSync(join(input.outDir, "figures", "volcano.provenance.json"), volcanoProv);
  const log = `[plot] kind=volcano ms=${Date.now() - started} genes=${summaryValue(summary, "n_plotted")} up=${summaryValue(summary, "n_up")} down=${summaryValue(summary, "n_down")} ns=${summaryValue(summary, "n_ns")} capped=${summaryValue(summary, "n_padj_capped")}${usedFallback ? " renderer=svg-fallback" : ""}\n`;
  return { file: join(input.outDir, "volcano.svg"), log };
}

function runMaPlotPath(
  input: RunPlotInput,
  started: number,
): Promise<{ file: string; log: string }> {
  const rows = parseDeg(input.sourceText);
  const svg = maPlotSvg(rows, figureTitle("ma_plot", input.title), { padjCutoff: input.padjCutoff ?? 0.05 });
  const sparkline = ["gene\tbaseMean\tlog2FC\tpadj", ...rows.map((r) => [r.gene, r.baseMean, r.log2FC, r.padj].join("\t"))].join("\n") + "\n";
  const summary = summaryBlock({
    n_rows: rows.length,
    n_sig: rows.filter((r) => Number.isFinite(r.padj) && r.padj <= (input.padjCutoff ?? 0.05)).length,
    padj_cutoff: input.padjCutoff ?? 0.05,
    kind: "ma_plot",
    input: input.sourceName || "",
  });
  return writeKind(input, "ma_plot", svg, "MA plot of mean expression vs log2 fold change", sparkline, summary, started);
}

function runHeatmapPath(
  input: RunPlotInput,
  started: number,
): Promise<{ file: string; log: string }> {
  const matrix = parseWideMatrix(input.sourceText);
  if (!matrix.rowLabels.length) throw new Error("heatmap input needs wide matrix (rows × samples)");
  const rowKeep = Math.min(60, matrix.rowLabels.length);
  const variance = matrix.values.map((row) => {
    const finite = row.filter((v) => Number.isFinite(v));
    if (finite.length < 2) return -Infinity;
    const mean = finite.reduce((a, b) => a + b, 0) / finite.length;
    return finite.reduce((a, b) => a + (b - mean) ** 2, 0);
  });
  const order = variance
    .map((v, i) => ({ v, i }))
    .sort((a, b) => b.v - a.v)
    .slice(0, rowKeep)
    .map((x) => x.i);
  const subRows = order.map((i) => matrix.rowLabels[i]);
  const subMat = order.map((i) => matrix.values[i]);
  const z = subMat.map((row) => {
    const finite = row.filter((v) => Number.isFinite(v));
    if (finite.length < 2) return row.map(() => 0);
    const m = finite.reduce((a, b) => a + b, 0) / finite.length;
    const sd = Math.sqrt(finite.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, finite.length - 1)) || 1;
    return row.map((v) => (Number.isFinite(v) ? (v - m) / sd : 0));
  });
  const svg = heatmapSvg(subRows, matrix.colLabels, z, figureTitle("heatmap", input.title));
  const table = ["row\t" + matrix.colLabels.join("\t"), ...subRows.map((r, i) => `${r}\t${subMat[i].map((v) => (Number.isFinite(v) ? v.toFixed(4) : "NA")).join("\t")}`)].join("\n") + "\n";
  const summary = summaryBlock({
    n_rows: matrix.rowLabels.length,
    n_rows_plotted: subRows.length,
    n_samples: matrix.colLabels.length,
    kind: "heatmap",
    input: input.sourceName || "",
  });
  return writeKind(input, "heatmap", svg, "Heatmap of the top variable rows (z-score colour)", table, summary, started);
}

function runBarOrPcaPath(
  input: RunPlotInput,
  started: number,
): Promise<{ file: string; log: string }> {
  let svg: string;
  let table: string;
  let summary: string;
  let note: string;
  if (input.kind === "bar") {
    const rows = parseTsv(input.sourceText);
    const labels = rows.slice(1).map((r) => r[0] || "");
    const values = rows.slice(1).map((r) => Math.abs(Number(r[1]) || 0));
    const shown = labels.slice(0, 40);
    svg = barSvg(shown, values.slice(0, shown.length), input.title, "bar");
    table = barTable(labels, values);
    summary = summaryBlock({ n_rows: labels.length, kind: "bar", input: input.sourceName || "" });
    note = "Bar chart from the bound table";
  } else {
    // kind === "pca": real PCA (SVD) of log2(x+1), same recipe as the Tianhe pca template.
    const matrix = readMatrix(input.sourceText);
    if (matrix.colIds.length < 3 || matrix.rowIds.length < 2) {
      throw new Error("PCA 需要至少 3 个样本和 2 个基因。");
    }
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
    summary = summaryBlock({
      n_samples: matrix.colIds.length,
      n_genes: matrix.rowIds.length,
      variance_pc1: fit.variance[0],
      variance_pc2: fit.variance[1],
      kind: "pca",
      input: input.sourceName || "",
      renderer: "ts-svg",
    });
    note = "PCA of log2(x+1), samples in PC1/PC2";
  }
  return writeKind(input, input.kind, svg, note, table, summary, started);
}

function runScatterPath(
  input: RunPlotInput,
  started: number,
): Promise<{ file: string; log: string }> {
  const points = parseEmbedding(input.sourceText);
  if (!points.length) throw new Error("scatter input needs id/x/y (+ optional group) columns");
  const groups = [...new Set(points.map((p) => p.group || ""))].filter(Boolean);
  const pointsForSvg = points.map((p) => ({
    x: p.x,
    y: p.y,
    color: colorForGroup(p.group || "NA"),
    label: p.id,
  }));
  const firstId = points[0]?.id || "";
  const xlab = /tsne|t-SNE/i.test(firstId) ? "t-SNE_1" : /umap|UMAP/i.test(firstId) ? "UMAP_1" : "dim_1";
  const ylab = /tsne|t-SNE/i.test(firstId) ? "t-SNE_2" : /umap|UMAP/i.test(firstId) ? "UMAP_2" : "dim_2";
  const svg = scatterSvg(pointsForSvg, figureTitle("scatter", input.title), xlab, ylab);
  const table = ["id\tx\ty\tgroup", ...points.map((p) => `${p.id}\t${p.x}\t${p.y}\t${p.group}`)].join("\n") + "\n";
  const summary = summaryBlock({
    n_points: points.length,
    n_groups: groups.length,
    groups: groups.join("|"),
    kind: "scatter",
    input: input.sourceName || "",
  });
  return writeKind(input, "scatter", svg, "Embedding scatter (UMAP / t-SNE / PCA style)", table, summary, started);
}

function runBoxPath(
  input: RunPlotInput,
  started: number,
): Promise<{ file: string; log: string }> {
  const groups = parseLongOrWideGroups(input.sourceText);
  if (!groups.length) throw new Error("box input needs long (group, value) or wide (rows × groups) format");
  const svg = boxSvg(groups, figureTitle("box", input.title), "value");
  const table = ["group\tvalue", ...groups.flatMap((g) => g.values.map((v) => `${g.name}\t${v}`))].join("\n") + "\n";
  const summary = summaryBlock({
    n_groups: groups.length,
    n_values: groups.reduce((a, g) => a + g.values.length, 0),
    groups: groups.map((g) => `${g.name}:${g.values.length}`).join("|"),
    kind: "box",
    input: input.sourceName || "",
  });
  return writeKind(input, "box", svg, "Box plot of values per group", table, summary, started);
}

function runViolinPath(
  input: RunPlotInput,
  started: number,
): Promise<{ file: string; log: string }> {
  const groups = parseLongOrWideGroups(input.sourceText);
  if (!groups.length) throw new Error("violin input needs long (group, value) or wide (rows × groups) format");
  const svg = violinSvg(groups, figureTitle("violin", input.title), "value");
  const table = ["group\tvalue", ...groups.flatMap((g) => g.values.map((v) => `${g.name}\t${v}`))].join("\n") + "\n";
  const summary = summaryBlock({
    n_groups: groups.length,
    n_values: groups.reduce((a, g) => a + g.values.length, 0),
    groups: groups.map((g) => g.name).join("|"),
    kind: "violin",
    input: input.sourceName || "",
  });
  return writeKind(input, "violin", svg, "Violin plot showing distribution per group", table, summary, started);
}

function runDotPath(
  input: RunPlotInput,
  started: number,
): Promise<{ file: string; log: string }> {
  const rows = parseEnrichment(input.sourceText);
  if (!rows.length) throw new Error("dot input needs label, ratio (+ negLog, count) columns");
  const svg = dotplotSvg(rows, figureTitle("dot", input.title));
  const table = ["label\tratio\tnegLog\tcount", ...rows.map((r) => `${r.label}\t${r.ratio}\t${r.negLog}\t${r.count}`)].join("\n") + "\n";
  const summary = summaryBlock({
    n_rows: rows.length,
    top_negLog: rows.length ? Math.max(0, ...rows.map((r) => r.negLog)) : 0,
    top_count: rows.length ? Math.max(0, ...rows.map((r) => r.count)) : 0,
    kind: "dot",
    input: input.sourceName || "",
  });
  return writeKind(input, "dot", svg, "Dot plot of the top pathway enrichments", table, summary, started);
}

function runKmPath(
  input: RunPlotInput,
  started: number,
): Promise<{ file: string; log: string }> {
  const rows = parseSurvival(input.sourceText);
  if (!rows.length) throw new Error("km input needs time, event, group columns");
  const groupNames = [...new Set(rows.map((r) => r.group || "all"))];
  const curves = groupNames.map((g, idx) => ({
    name: g,
    color: seriesColor(idx),
    curve: kaplanMeier(
      rows.filter((r) => r.group === g).map((r) => r.time),
      rows.filter((r) => r.group === g).map((r) => r.event),
    ),
  }));
  const svg = kmSvg(curves, figureTitle(input.kind, input.title));
  const table = ["time\tevent\tgroup", ...rows.map((r) => `${r.time}\t${r.event}\t${r.group}`)].join("\n") + "\n";
  const summary = summaryBlock({
    n_subjects: rows.length,
    n_groups: groupNames.length,
    groups: groupNames.join("|"),
    kind: "km",
    input: input.sourceName || "",
  });
  return writeKind(input, input.kind, svg, "Kaplan-Meier survival curve per group", table, summary, started);
}

async function writeKind(
  input: { kind: PlotKind; outDir: string; title?: string; sourceName?: string },
  kind: PlotKind,
  svg: string,
  note: string,
  table: string,
  summary: string,
  started: number,
): Promise<{ file: string; log: string }> {
  const styled = publicationSvg(svg);
  const provenance = publicationProvenanceJson(kind, styled);
  await writeDelivery(input.outDir, [
    { path: `${kind}.svg`, body: styled },
    { path: `figures/${kind}.svg`, body: styled },
    { path: `${kind}.provenance.json`, body: provenance },
    { path: `figures/${kind}.provenance.json`, body: provenance },
    { path: "figures/FIGURE_INDEX.md", body: indexFor(kind, note) },
    { path: "results/result.tsv", body: table },
    { path: "results/summary.tsv", body: summary },
  ]);
  const log = `[plot] kind=${kind} ms=${Date.now() - started}\n`;
  return { file: join(input.outDir, `${kind}.svg`), log };
}
