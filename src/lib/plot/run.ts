import { writeFile } from "fs/promises";
import { join } from "path";
import { parseTsv, type DegRow } from "@/lib/pipelines/deseq";

export type PlotKind = "volcano" | "pca" | "bar";

/**
 * Journal-facing titles written into figure files.
 * Product names stay in the app shell (see FIGURE_UI_CAPTIONS), never in pixels.
 */
export const SCIENTIFIC_TITLES: Record<PlotKind, string> = {
  volcano: "Volcano plot",
  bar: "Bar chart",
  pca: "Sample means",
};

/**
 * Product captions for HTML around a figure (card label, figcaption).
 * Do not pass these into SVG/PNG writers or delivery image files.
 */
export const FIGURE_UI_CAPTIONS: Record<PlotKind, string> = {
  volcano: "智生 · 火山图",
  bar: "智生 · 柱状图",
  pca: "智生 · 样本均值",
};

/** Product marks that must not be rasterized or saved inside a figure. */
const PRODUCT_MARK = /智生|biogenius|云算/i;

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

/** Scientific title for a figure file. Branded or empty input falls back. */
export function figureTitle(kind: PlotKind, requested?: string): string {
  const raw = requested?.trim() ?? "";
  if (!raw || PRODUCT_MARK.test(raw)) return SCIENTIFIC_TITLES[kind];
  return raw;
}

function svgWrap(inner: string, w = 640, h = 420) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="100%" height="100%" fill="${PAPER_BG}"/>
  ${inner}
</svg>`;
}

function titleText(kind: PlotKind, title: string | undefined, w: number): string {
  const text = xmlText(figureTitle(kind, title));
  return `<text x="${w / 2}" y="28" text-anchor="middle" fill="${INK}" font-size="16" font-family="sans-serif">${text}</text>`;
}

export function volcanoSvg(rows: DegRow[], title?: string): string {
  const w = 640;
  const h = 420;
  const pad = 50;
  const xs = rows.map((r) => r.log2FC);
  const ys = rows.map((r) => -Math.log10(Math.max(r.padj, 1e-12)));
  const minX = Math.min(-4, ...xs);
  const maxX = Math.max(4, ...xs);
  const maxY = Math.max(8, ...ys);
  const sx = (x: number) => pad + ((x - minX) / (maxX - minX)) * (w - pad * 2);
  const sy = (y: number) => h - pad - (y / maxY) * (h - pad * 2);
  const dots = rows
    .slice(0, 400)
    .map((r) => {
      const x = sx(r.log2FC);
      const y = sy(-Math.log10(Math.max(r.padj, 1e-12)));
      const sig = r.padj < 0.05 && Math.abs(r.log2FC) >= 1;
      const color = !sig ? "#64748b" : r.log2FC > 0 ? "#c0392b" : "#2471a3";
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.4" fill="${color}" opacity="0.9"/>`;
    })
    .join("");
  return svgWrap(
    `${titleText("volcano", title, w)}
     <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="${AXIS}"/>
     <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="${AXIS}"/>
     <text x="${w / 2}" y="${h - 16}" text-anchor="middle" fill="${INK}" font-size="12" font-family="sans-serif">log2FC</text>
     <text x="18" y="${h / 2}" fill="${INK}" font-size="12" font-family="sans-serif" transform="rotate(-90 18 ${h / 2})">-log10(padj)</text>
     ${dots}`,
  );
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

export function parseDeg(text: string): DegRow[] {
  const rows = parseTsv(text);
  const header = rows[0].map((h) => h.toLowerCase());
  const gi = header.findIndex((h) => h === "gene");
  const fi = header.findIndex((h) => h.includes("log2"));
  const pi = header.findIndex((h) => h === "padj" || h === "pvalue");
  if (gi < 0 || fi < 0) throw new Error("差异表需要 gene 与 log2FC 列");
  return rows.slice(1).map((r) => ({
    gene: r[gi],
    baseMean: Number(r[header.findIndex((h) => h.includes("mean"))] || 0),
    log2FC: Number(r[fi]),
    pvalue: Number(r[pi] || 1),
    padj: Number(r[header.findIndex((h) => h === "padj")] || r[pi] || 1),
  }));
}

export async function runPlot(input: {
  kind: PlotKind;
  sourceText: string;
  outDir: string;
  title?: string;
}): Promise<{ file: string; log: string }> {
  const started = Date.now();
  let svg: string;
  if (input.kind === "volcano") {
    svg = volcanoSvg(parseDeg(input.sourceText), input.title);
  } else if (input.kind === "bar") {
    const rows = parseTsv(input.sourceText);
    const labels = rows.slice(1, 13).map((r) => r[0]);
    const values = rows.slice(1, 13).map((r) => Math.abs(Number(r[1]) || 0));
    svg = barSvg(labels, values, input.title, "bar");
  } else {
    const rows = parseTsv(input.sourceText);
    const labels = rows[0].slice(1, 7);
    const values = labels.map((_, j) => {
      const col = rows.slice(1).map((r) => Number(r[j + 1]) || 0);
      return col.reduce((a, b) => a + b, 0) / (col.length || 1);
    });
    svg = barSvg(labels, values, input.title, "pca");
  }
  const file = join(input.outDir, `${input.kind}.svg`);
  await writeFile(file, svg, "utf8");
  const log = `[plot] kind=${input.kind} ms=${Date.now() - started}\n`;
  return { file, log };
}
