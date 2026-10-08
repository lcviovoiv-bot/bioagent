import type { DegRow } from "@/lib/pipelines/deseq";
import { parseTsv } from "@/lib/pipelines/deseq";
import { figureTitle } from "@/lib/plot/captions";
import {
  drawText,
  drawTextRotated,
  encodePng,
  fillRgb,
  parseHexColor,
  stampDisk,
  strokeLine,
  textWidth,
  type Rgb,
} from "@/lib/plot/png";

export const VOLCANO_WIDTH = 1200;
export const VOLCANO_HEIGHT = 900;
export const PNG_SCALE = 2;
export const PADJ_FLOOR = 1e-300;
export const DEFAULT_PADJ_CUTOFF = 0.05;
export const DEFAULT_LOG2FC_CUTOFF = 1;
export const DEFAULT_TOP_N = 10;

const PAD_L = 96;
const PAD_R = 214;
const PAD_T = 64;
const PAD_B = 84;
const UP = "#c0392b";
const DOWN = "#2471a3";
const NS = "#94a3b8";
const INK = "#0f172a";
const AXIS = "#334155";
const GRID = "#64748b";

const NA_CELL = /^(na|nan|null|none|\.|)$/i;
const SYMBOL_HEADERS = ["symbol", "gene_symbol", "genesymbol", "gene_name", "genename", "external_gene_name"];

export type VolcanoCategory = "up" | "down" | "ns";

export type VolcanoOptions = {
  title?: string;
  padjCutoff?: number;
  log2fcCutoff?: number;
  topN?: number;
  sourceName?: string;
};

type RawGene = {
  gene: string;
  symbol: string;
  baseMean: number | null;
  log2FC: number;
  pvalue: number | null;
  padj: number | null;
};

export type VolcanoStats = {
  nGenes: number;
  nPlotted: number;
  nSkipped: number;
  nUp: number;
  nDown: number;
  nNs: number;
  nPadjCapped: number;
  nPadjMissing: number;
  yCap: number;
  padjCap: number;
  yAxisUses: "padj" | "pvalue";
  padjCutoff: number;
  log2fcCutoff: number;
  topN: number;
  sourceName: string;
  title: string;
  width: number;
  height: number;
  pngWidth: number;
  pngHeight: number;
};

export type VolcanoPackage = {
  svg: string;
  png: Buffer;
  table: string;
  summary: string;
  figureIndex: string;
  report: string;
  stats: VolcanoStats;
};

type Plotted = RawGene & {
  y: number;
  capped: boolean;
  category: VolcanoCategory;
  label: string;
};

type LabelBox = { x: number; y: number; w: number; h: number; text: string; anchorX: number; anchorY: number };

function finiteOrNull(cell: string | undefined): number | null {
  if (cell == null) return null;
  const text = cell.trim();
  if (!text || NA_CELL.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function colIndex(header: string[], names: string[]): number {
  const lower = header.map((cell) => cell.trim().toLowerCase());
  for (const name of names) {
    const index = lower.indexOf(name);
    if (index >= 0) return index;
  }
  return -1;
}

export function parseVolcanoTable(text: string): { genes: RawGene[]; yAxisUses: "padj" | "pvalue" } {
  const rows = parseTsv(text);
  if (rows.length < 2) throw new Error("差异表需要 gene 与 log2FC 列");
  const header = rows[0];
  const geneI = colIndex(header, ["gene", "gene_id", "geneid", "id"]);
  const fcI = header.findIndex((cell) => cell.trim().toLowerCase().includes("log2"));
  if (geneI < 0 || fcI < 0) throw new Error("差异表需要 gene 与 log2FC 列");
  const padjI = colIndex(header, ["padj", "fdr", "qvalue", "q_value", "adj.p.val", "padjust"]);
  const pI = colIndex(header, ["pvalue", "p_value", "p.value", "pval", "p"]);
  const meanI = header.findIndex((cell) => /mean/i.test(cell));
  const symbolI = colIndex(header, SYMBOL_HEADERS);
  const yAxisUses = padjI >= 0 ? "padj" : "pvalue";
  const scoreI = padjI >= 0 ? padjI : pI;
  const genes: RawGene[] = [];
  for (const row of rows.slice(1)) {
    const log2FC = finiteOrNull(row[fcI]);
    if (log2FC == null) continue;
    genes.push({
      gene: (row[geneI] || "").trim() || `row${genes.length + 1}`,
      symbol: symbolI >= 0 ? (row[symbolI] || "").trim() : "",
      baseMean: meanI >= 0 ? finiteOrNull(row[meanI]) : null,
      log2FC,
      pvalue: pI >= 0 ? finiteOrNull(row[pI]) : null,
      padj: scoreI >= 0 ? finiteOrNull(row[scoreI]) : null,
    });
  }
  return { genes, yAxisUses };
}

function genesFromDeg(rows: DegRow[]): RawGene[] {
  return rows
    .filter((row) => Number.isFinite(row.log2FC))
    .map((row) => ({
      gene: row.gene,
      symbol: "",
      baseMean: Number.isFinite(row.baseMean) ? row.baseMean : null,
      log2FC: row.log2FC,
      pvalue: Number.isFinite(row.pvalue) ? row.pvalue : null,
      padj: Number.isFinite(row.padj) ? row.padj : null,
    }));
}

function maxValue(values: number[], floor: number): number {
  let max = floor;
  for (const value of values) if (value > max) max = value;
  return max;
}

function niceStep(span: number, count: number): number {
  const raw = Math.max(span, 1e-9) / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const err = raw / mag;
  const nice = err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1;
  return nice * mag;
}

function ticksBetween(min: number, max: number, step: number): number[] {
  const ticks: number[] = [];
  const start = Math.ceil((min - step * 1e-9) / step) * step;
  for (let value = start; value <= max + step * 1e-6; value += step) {
    ticks.push(Math.abs(value) < step * 1e-6 ? 0 : Number(value.toPrecision(12)));
  }
  return ticks;
}

function formatTick(value: number): string {
  if (Math.abs(value) < 1e-9) return "0";
  const abs = Math.abs(value);
  if (abs >= 1000 || abs < 0.01) return value.toExponential(0);
  const rounded = Math.round(value * 1000) / 1000;
  return String(rounded);
}

function formatNum(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "NA";
  if (value === 0) return "0";
  const abs = Math.abs(value);
  if (abs >= 1000 || abs < 0.001) return value.toExponential(4);
  return String(Math.round(value * 1e6) / 1e6);
}

function xml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function overlaps(a: LabelBox, b: LabelBox): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

type Scene = {
  plotted: Plotted[];
  stats: VolcanoStats;
  xMin: number;
  xMax: number;
  yMax: number;
  xTicks: number[];
  yTicks: number[];
  labels: LabelBox[];
  sx: (value: number) => number;
  sy: (value: number) => number;
};

function buildScene(genes: RawGene[], yAxisUses: "padj" | "pvalue", options: VolcanoOptions): Scene {
  const padjCutoff = options.padjCutoff ?? DEFAULT_PADJ_CUTOFF;
  const log2fcCutoff = options.log2fcCutoff ?? DEFAULT_LOG2FC_CUTOFF;
  const topN = Math.max(0, Math.floor(options.topN ?? DEFAULT_TOP_N));
  const title = figureTitle("volcano", options.title);
  let smallestPositive = PADJ_FLOOR;
  let sawPositive = false;
  for (const gene of genes) {
    const value = gene.padj;
    if (value == null || !(value > 0) || !Number.isFinite(value)) continue;
    if (!sawPositive || value < smallestPositive) smallestPositive = value;
    sawPositive = true;
  }
  if (!sawPositive) smallestPositive = PADJ_FLOOR;
  const padjCap = Math.max(Math.min(smallestPositive, 1), PADJ_FLOOR);
  const yCap = -Math.log10(padjCap);

  let nPadjCapped = 0;
  let nPadjMissing = 0;
  const plotted: Plotted[] = genes.map((gene) => {
    let y = 0;
    let capped = false;
    if (gene.padj == null) {
      nPadjMissing += 1;
      y = 0;
    } else if (gene.padj <= 0 || gene.padj < PADJ_FLOOR) {
      nPadjCapped += 1;
      capped = true;
      y = yCap;
    } else {
      y = -Math.log10(gene.padj);
    }
    const significant = gene.padj != null && gene.padj < padjCutoff && Math.abs(gene.log2FC) >= log2fcCutoff;
    const category: VolcanoCategory = !significant ? "ns" : gene.log2FC > 0 ? "up" : "down";
    const label = (gene.symbol || gene.gene).slice(0, 24);
    return { ...gene, y, capped, category, label };
  });

  const dataAbs = maxValue(
    plotted.map((gene) => Math.abs(gene.log2FC)),
    Math.max(log2fcCutoff, 1),
  );
  const xStep = niceStep(dataAbs * 2.16, 6);
  const xMax = Math.max(xStep, Math.ceil((dataAbs * 1.08) / xStep) * xStep);
  const xMin = -xMax;
  const yData = maxValue(
    plotted.map((gene) => gene.y),
    Math.max(1, -Math.log10(padjCutoff)),
  );
  const yStep = niceStep(yData * 1.08, 6);
  const yMax = Math.max(yStep, Math.ceil((yData * 1.08) / yStep) * yStep);
  const xTicks = ticksBetween(xMin, xMax, xStep);
  const yTicks = ticksBetween(0, yMax, yStep);
  const plotW = VOLCANO_WIDTH - PAD_L - PAD_R;
  const plotH = VOLCANO_HEIGHT - PAD_T - PAD_B;
  const sx = (value: number) => PAD_L + ((value - xMin) / (xMax - xMin)) * plotW;
  const sy = (value: number) => VOLCANO_HEIGHT - PAD_B - (value / yMax) * plotH;

  const ranked = [...plotted].sort((a, b) => {
    const pa = a.padj == null ? Number.POSITIVE_INFINITY : a.padj;
    const pb = b.padj == null ? Number.POSITIVE_INFINITY : b.padj;
    if (pa !== pb) return pa - pb;
    return Math.abs(b.log2FC) - Math.abs(a.log2FC);
  });
  const significant = ranked.filter((gene) => gene.category !== "ns");
  const chosen = (significant.length >= topN ? significant : ranked).slice(0, topN);
  const labels: LabelBox[] = [];
  const plotBox = { x: PAD_L, y: PAD_T, w: plotW, h: plotH };
  for (const gene of chosen) {
    const anchorX = sx(gene.log2FC);
    const anchorY = sy(gene.y);
    const font = 13;
    const w = Math.max(18, gene.label.length * font * 0.58);
    const h = font + 2;
    const candidates = [
      { x: anchorX + 7, y: anchorY - h },
      { x: anchorX - w - 7, y: anchorY - h },
      { x: anchorX - w / 2, y: anchorY - h - 8 },
      { x: anchorX - w / 2, y: anchorY + 6 },
      { x: anchorX + 8, y: anchorY - h - 12 },
      { x: anchorX - w - 8, y: anchorY - h - 12 },
      { x: anchorX + 8, y: anchorY + 6 },
      { x: anchorX - w - 8, y: anchorY + 6 },
    ];
    const placed = candidates
      .map((box) => ({ ...box, w, h, text: gene.label, anchorX, anchorY }))
      .find(
        (box) =>
          box.x >= plotBox.x + 2 &&
          box.y >= plotBox.y + 2 &&
          box.x + box.w <= plotBox.x + plotBox.w - 2 &&
          box.y + box.h <= plotBox.y + plotBox.h - 2 &&
          labels.every((other) => !overlaps(box, other)),
      );
    if (placed) labels.push(placed);
  }

  const stats: VolcanoStats = {
    nGenes: genes.length,
    nPlotted: plotted.length,
    nSkipped: 0,
    nUp: plotted.filter((gene) => gene.category === "up").length,
    nDown: plotted.filter((gene) => gene.category === "down").length,
    nNs: plotted.filter((gene) => gene.category === "ns").length,
    nPadjCapped,
    nPadjMissing,
    yCap,
    padjCap,
    yAxisUses,
    padjCutoff,
    log2fcCutoff,
    topN,
    sourceName: options.sourceName?.trim() || "",
    title,
    width: VOLCANO_WIDTH,
    height: VOLCANO_HEIGHT,
    pngWidth: VOLCANO_WIDTH * PNG_SCALE,
    pngHeight: VOLCANO_HEIGHT * PNG_SCALE,
  };
  return { plotted, stats, xMin, xMax, yMax, xTicks, yTicks, labels, sx, sy };
}

function capNote(stats: VolcanoStats): string {
  const axis = stats.yAxisUses === "padj" ? "padj" : "pvalue";
  const parts = [
    `${stats.nPlotted} genes plotted`,
    `${stats.nPadjCapped} ${axis}<=0 or <${PADJ_FLOOR} capped at ${formatNum(stats.padjCap)} (-log10=${formatNum(stats.yCap)})`,
  ];
  if (stats.nPadjMissing) parts.push(`${stats.nPadjMissing} missing ${axis} drawn as not significant at y=0`);
  return parts.join("; ");
}

function categoryColor(category: VolcanoCategory): string {
  if (category === "up") return UP;
  if (category === "down") return DOWN;
  return NS;
}

function renderSvg(scene: Scene, pointsPng: Buffer): string {
  const { stats } = scene;
  const plotRight = VOLCANO_WIDTH - PAD_R;
  const plotBottom = VOLCANO_HEIGHT - PAD_B;
  const yThresh = -Math.log10(stats.padjCutoff);
  const lines: string[] = [];
  lines.push(`<!-- n_plotted=${stats.nPlotted} n_up=${stats.nUp} n_down=${stats.nDown} n_ns=${stats.nNs} -->`);
  lines.push(
    `<image href="data:image/png;base64,${pointsPng.toString("base64")}" x="0" y="0" width="${VOLCANO_WIDTH}" height="${VOLCANO_HEIGHT}"/>`,
  );
  lines.push(
    `<rect x="${PAD_L}" y="${PAD_T}" width="${plotRight - PAD_L}" height="${plotBottom - PAD_T}" fill="none" stroke="${AXIS}" stroke-width="1.2"/>`,
  );
  for (const tick of scene.xTicks) {
    const x = scene.sx(tick);
    lines.push(`<line x1="${x.toFixed(1)}" y1="${plotBottom}" x2="${x.toFixed(1)}" y2="${plotBottom + 6}" stroke="${AXIS}"/>`);
    lines.push(
      `<text x="${x.toFixed(1)}" y="${plotBottom + 22}" text-anchor="middle" fill="${INK}" font-size="13" font-family="sans-serif">${formatTick(tick)}</text>`,
    );
  }
  for (const tick of scene.yTicks) {
    const y = scene.sy(tick);
    lines.push(`<line x1="${PAD_L - 6}" y1="${y.toFixed(1)}" x2="${PAD_L}" y2="${y.toFixed(1)}" stroke="${AXIS}"/>`);
    lines.push(
      `<text x="${PAD_L - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="${INK}" font-size="13" font-family="sans-serif">${formatTick(tick)}</text>`,
    );
  }
  const xPos = scene.sx(stats.log2fcCutoff);
  const xNeg = scene.sx(-stats.log2fcCutoff);
  const yLine = scene.sy(Math.min(yThresh, scene.yMax));
  lines.push(
    `<line x1="${xPos.toFixed(1)}" y1="${PAD_T}" x2="${xPos.toFixed(1)}" y2="${plotBottom}" stroke="${GRID}" stroke-width="1.2" stroke-dasharray="6 4"/>`,
  );
  lines.push(
    `<line x1="${xNeg.toFixed(1)}" y1="${PAD_T}" x2="${xNeg.toFixed(1)}" y2="${plotBottom}" stroke="${GRID}" stroke-width="1.2" stroke-dasharray="6 4"/>`,
  );
  lines.push(
    `<line x1="${PAD_L}" y1="${yLine.toFixed(1)}" x2="${plotRight}" y2="${yLine.toFixed(1)}" stroke="${GRID}" stroke-width="1.2" stroke-dasharray="6 4"/>`,
  );
  for (const label of scene.labels) {
    lines.push(
      `<line x1="${label.anchorX.toFixed(1)}" y1="${label.anchorY.toFixed(1)}" x2="${(label.x + 2).toFixed(1)}" y2="${(label.y + label.h / 2).toFixed(1)}" stroke="${AXIS}" stroke-width="0.7"/>`,
    );
    lines.push(
      `<text x="${label.x.toFixed(1)}" y="${(label.y + label.h - 3).toFixed(1)}" fill="${INK}" font-size="13" font-family="sans-serif" stroke="#ffffff" stroke-width="3" paint-order="stroke">${xml(label.text)}</text>`,
    );
  }
  lines.push(
    `<text x="${VOLCANO_WIDTH / 2}" y="36" text-anchor="middle" fill="${INK}" font-size="22" font-family="sans-serif">${xml(stats.title)}</text>`,
  );
  lines.push(
    `<text x="${(PAD_L + plotRight) / 2}" y="${VOLCANO_HEIGHT - 28}" text-anchor="middle" fill="${INK}" font-size="16" font-family="sans-serif">log2 fold change</text>`,
  );
  lines.push(
    `<text x="28" y="${(PAD_T + plotBottom) / 2}" fill="${INK}" font-size="16" font-family="sans-serif" transform="rotate(-90 28 ${(PAD_T + plotBottom) / 2})">-log10 adjusted p</text>`,
  );
  const legendX = plotRight + 18;
  let legendY = PAD_T + 8;
  const legend = [
    [UP, `Up ${stats.nUp}`],
    [DOWN, `Down ${stats.nDown}`],
    [NS, `NS ${stats.nNs}`],
  ] as const;
  for (const [color, text] of legend) {
    lines.push(`<circle cx="${legendX + 6}" cy="${legendY + 4}" r="6" fill="${color}"/>`);
    lines.push(
      `<text x="${legendX + 18}" y="${legendY + 8}" fill="${INK}" font-size="14" font-family="sans-serif">${xml(text)}</text>`,
    );
    legendY += 24;
  }
  lines.push(
    `<text x="${legendX}" y="${legendY + 16}" fill="${INK}" font-size="12" font-family="sans-serif">|log2FC| &gt;= ${formatTick(stats.log2fcCutoff)}</text>`,
  );
  lines.push(
    `<text x="${legendX}" y="${legendY + 34}" fill="${INK}" font-size="12" font-family="sans-serif">padj &lt; ${formatTick(stats.padjCutoff)}</text>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${VOLCANO_WIDTH}" height="${VOLCANO_HEIGHT}" viewBox="0 0 ${VOLCANO_WIDTH} ${VOLCANO_HEIGHT}">
  <rect width="100%" height="100%" fill="#ffffff"/>
  ${lines.join("\n  ")}
</svg>
`;
}

function paintPoints(scene: Scene, scale: number): Uint8Array {
  const width = VOLCANO_WIDTH * scale;
  const height = VOLCANO_HEIGHT * scale;
  const rgb = fillRgb(width, height);
  const order: VolcanoCategory[] = ["ns", "down", "up"];
  for (const category of order) {
    const color = parseHexColor(categoryColor(category));
    const radius = (category === "ns" ? 1.35 : 2.4) * scale;
    for (const gene of scene.plotted) {
      if (gene.category !== category) continue;
      stampDisk(rgb, width, height, scene.sx(gene.log2FC) * scale, scene.sy(gene.y) * scale, radius, color);
    }
  }
  return rgb;
}

function paintFull(scene: Scene, rgb: Uint8Array): void {
  const scale = PNG_SCALE;
  const width = VOLCANO_WIDTH * scale;
  const height = VOLCANO_HEIGHT * scale;
  const ink = parseHexColor(INK);
  const axis = parseHexColor(AXIS);
  const grid = parseHexColor(GRID);
  const s = (value: number) => value * scale;
  const plotRight = s(VOLCANO_WIDTH - PAD_R);
  const plotBottom = s(VOLCANO_HEIGHT - PAD_B);
  const plotLeft = s(PAD_L);
  const plotTop = s(PAD_T);
  strokeLine(rgb, width, height, plotLeft, plotTop, plotRight, plotTop, axis, 2, 0);
  strokeLine(rgb, width, height, plotRight, plotTop, plotRight, plotBottom, axis, 2, 0);
  strokeLine(rgb, width, height, plotLeft, plotBottom, plotRight, plotBottom, axis, 2, 0);
  strokeLine(rgb, width, height, plotLeft, plotTop, plotLeft, plotBottom, axis, 2, 0);
  const yThresh = -Math.log10(scene.stats.padjCutoff);
  const dash = 6 * scale;
  strokeLine(rgb, width, height, s(scene.sx(scene.stats.log2fcCutoff)), plotTop, s(scene.sx(scene.stats.log2fcCutoff)), plotBottom, grid, 2, dash);
  strokeLine(rgb, width, height, s(scene.sx(-scene.stats.log2fcCutoff)), plotTop, s(scene.sx(-scene.stats.log2fcCutoff)), plotBottom, grid, 2, dash);
  strokeLine(rgb, width, height, plotLeft, s(scene.sy(Math.min(yThresh, scene.yMax))), plotRight, s(scene.sy(Math.min(yThresh, scene.yMax))), grid, 2, dash);
  const font = 3;
  for (const tick of scene.xTicks) {
    const label = formatTick(tick);
    const x = s(scene.sx(tick)) - textWidth(label, font) / 2;
    drawText(rgb, width, height, label, x, plotBottom + 8, ink, font);
  }
  for (const tick of scene.yTicks) {
    const label = formatTick(tick);
    drawText(rgb, width, height, label, plotLeft - textWidth(label, font) - 8, s(scene.sy(tick)) - 8, ink, font);
  }
  for (const label of scene.labels) {
    drawText(rgb, width, height, label.text, s(label.x), s(label.y), ink, 2);
  }
  const title = scene.stats.title;
  drawText(rgb, width, height, title, (width - textWidth(title, 4)) / 2, 16, ink, 4);
  const xTitle = "log2 fold change";
  drawText(rgb, width, height, xTitle, (plotLeft + plotRight) / 2 - textWidth(xTitle, 3) / 2, height - 36, ink, 3);
  const yTitle = "-log10 adjusted p";
  drawTextRotated(rgb, width, height, yTitle, 18, (plotTop + plotBottom) / 2 + textWidth(yTitle, 3) / 2, ink, 3);
  const legend = [
    [UP, `Up ${scene.stats.nUp}`],
    [DOWN, `Down ${scene.stats.nDown}`],
    [NS, `NS ${scene.stats.nNs}`],
  ] as const;
  let legendY = plotTop + 8;
  const legendX = plotRight + 24;
  for (const [color, text] of legend) {
    stampDisk(rgb, width, height, legendX + 8, legendY + 8, 7, parseHexColor(color));
    drawText(rgb, width, height, text, legendX + 22, legendY, ink, 3);
    legendY += 36;
  }
  drawText(rgb, width, height, `|log2FC| >= ${formatTick(scene.stats.log2fcCutoff)}`, legendX, legendY + 12, ink, 2);
  drawText(rgb, width, height, `padj < ${formatTick(scene.stats.padjCutoff)}`, legendX, legendY + 36, ink, 2);
}

function renderTable(scene: Scene): string {
  const lines = ["gene\tsymbol\tbaseMean\tlog2FC\tpvalue\tpadj\tnegLog10Padj\tcategory"];
  for (const gene of scene.plotted) {
    lines.push(
      [
        gene.gene,
        gene.symbol,
        formatNum(gene.baseMean),
        formatNum(gene.log2FC),
        formatNum(gene.pvalue),
        formatNum(gene.padj),
        formatNum(gene.y),
        gene.category,
      ].join("\t"),
    );
  }
  return lines.join("\n") + "\n";
}

function renderSummary(scene: Scene): string {
  const { stats } = scene;
  const rows: Array<[string, string]> = [
    ["n_genes", String(stats.nPlotted)],
    ["n_up", String(stats.nUp)],
    ["n_down", String(stats.nDown)],
    ["n_ns", String(stats.nNs)],
    ["n_padj_capped", String(stats.nPadjCapped)],
    ["n_padj_missing", String(stats.nPadjMissing)],
    ["padj_cutoff", String(stats.padjCutoff)],
    ["log2fc_cutoff", String(stats.log2fcCutoff)],
    ["padj_floor", String(PADJ_FLOOR)],
    ["padj_cap", formatNum(stats.padjCap)],
    ["y_cap", formatNum(stats.yCap)],
    ["y_axis", stats.yAxisUses === "padj" ? "-log10(padj)" : "-log10(pvalue)"],
    ["top_n", String(stats.topN)],
    ["input", stats.sourceName || "table.tsv"],
    ["width", String(stats.width)],
    ["height", String(stats.height)],
    ["png_width", String(stats.pngWidth)],
    ["png_height", String(stats.pngHeight)],
    ["note", capNote(stats)],
  ];
  return ["metric\tvalue", ...rows.map((row) => row.join("\t"))].join("\n") + "\n";
}

function renderIndex(stats: VolcanoStats): string {
  const input = stats.sourceName ? `输入文件：\`${stats.sourceName}\`。` : "";
  return `# 图表索引

- \`volcano.svg\` — ${stats.title}（${stats.width}×${stats.height}）。横轴 log2 fold change，纵轴 -log10 adjusted p。虚线阈值 |log2FC| ≥ ${stats.log2fcCutoff}，padj < ${stats.padjCutoff}。Up ${stats.nUp}，Down ${stats.nDown}，NS ${stats.nNs}。标注 ${stats.topN} 个基因。
- \`volcano.png\` — 同一张图，${stats.pngWidth}×${stats.pngHeight}（${PNG_SCALE}×）。

${input}${capNote(stats)}。
`;
}

function renderReport(stats: VolcanoStats): string {
  const input = stats.sourceName ? `- 输入文件：\`${stats.sourceName}\`` : "- 输入文件：作业目录中的差异表";
  return `# Volcano plot

${input}
- 基因数：${stats.nPlotted}（全部绘制）
- 上调 Up：${stats.nUp}
- 下调 Down：${stats.nDown}
- 不显著 NS：${stats.nNs}
- 阈值：|log2FC| ≥ ${stats.log2fcCutoff}，padj < ${stats.padjCutoff}
- 画布：${stats.width}×${stats.height} SVG，${stats.pngWidth}×${stats.pngHeight} PNG
- ${capNote(stats)}

## 图

- \`figures/volcano.svg\`
- \`figures/volcano.png\`
- \`results/result.tsv\` — 每个基因一行，含 category（up/down/ns）
- \`results/summary.tsv\` — 计数与参数

见 \`figures/FIGURE_INDEX.md\`。
`;
}

export function renderVolcanoPackage(genes: RawGene[], yAxisUses: "padj" | "pvalue", options: VolcanoOptions = {}): VolcanoPackage {
  const scene = buildScene(genes, yAxisUses, options);
  const rgb = paintPoints(scene, PNG_SCALE);
  const pointsPng = encodePng(VOLCANO_WIDTH * PNG_SCALE, VOLCANO_HEIGHT * PNG_SCALE, rgb);
  paintFull(scene, rgb);
  return {
    svg: renderSvg(scene, pointsPng),
    png: encodePng(VOLCANO_WIDTH * PNG_SCALE, VOLCANO_HEIGHT * PNG_SCALE, rgb),
    table: renderTable(scene),
    summary: renderSummary(scene),
    figureIndex: renderIndex(scene.stats),
    report: renderReport(scene.stats),
    stats: scene.stats,
  };
}

export function volcanoFromDeg(rows: DegRow[], titleOrOptions?: string | VolcanoOptions): VolcanoPackage {
  const options: VolcanoOptions = typeof titleOrOptions === "string" ? { title: titleOrOptions } : { ...titleOrOptions };
  return renderVolcanoPackage(genesFromDeg(rows), "padj", options);
}

export function volcanoFromTable(text: string, options: VolcanoOptions = {}): VolcanoPackage {
  const parsed = parseVolcanoTable(text);
  return renderVolcanoPackage(parsed.genes, parsed.yAxisUses, options);
}
