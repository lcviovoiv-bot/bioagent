/**
 * Plot rendering is CPU/SVG only: do not import http/https/net/dns/fetch here.
 * Network and path isolation are enforced by `runPlotInSandbox`.
 */
import { writeFile } from "fs/promises";
import { join } from "path";
import { parseTsv, type DegRow } from "@/lib/pipelines/deseq";

export type PlotKind = "volcano" | "pca" | "bar";

function svgWrap(inner: string, w = 640, h = 420) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="100%" height="100%" fill="#0f172a"/>
  ${inner}
</svg>`;
}

export function volcanoSvg(rows: DegRow[]): string {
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
      const color = !sig ? "#64748b" : r.log2FC > 0 ? "#34d399" : "#60a5fa";
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.4" fill="${color}" opacity="0.9"/>`;
    })
    .join("");
  return svgWrap(
    `<text x="${w / 2}" y="28" text-anchor="middle" fill="#e2e8f0" font-size="16">智生 · 火山图</text>
     <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="#475569"/>
     <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="#475569"/>
     <text x="${w / 2}" y="${h - 16}" text-anchor="middle" fill="#94a3b8" font-size="12">log2FC</text>
     <text x="18" y="${h / 2}" fill="#94a3b8" font-size="12" transform="rotate(-90 18 ${h / 2})">-log10(padj)</text>
     ${dots}`,
  );
}

export function barSvg(labels: string[], values: number[], title: string): string {
  const w = 640;
  const h = 420;
  const pad = 50;
  const max = Math.max(...values, 1);
  const bw = (w - pad * 2) / labels.length;
  const bars = labels
    .map((lab, i) => {
      const bh = (values[i] / max) * (h - pad * 2);
      const x = pad + i * bw + 8;
      const y = h - pad - bh;
      return `<rect x="${x}" y="${y}" width="${Math.max(8, bw - 16)}" height="${bh}" fill="#38bdf8" rx="4"/>
        <text x="${x + (bw - 16) / 2}" y="${h - pad + 16}" text-anchor="middle" fill="#94a3b8" font-size="10">${lab}</text>`;
    })
    .join("");
  return svgWrap(
    `<text x="${w / 2}" y="28" text-anchor="middle" fill="#e2e8f0" font-size="16">${title}</text>${bars}`,
  );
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
    svg = volcanoSvg(parseDeg(input.sourceText));
  } else if (input.kind === "bar") {
    const rows = parseTsv(input.sourceText);
    const labels = rows.slice(1, 13).map((r) => r[0]);
    const values = rows.slice(1, 13).map((r) => Math.abs(Number(r[1]) || 0));
    svg = barSvg(labels, values, input.title || "智生 · 柱状图");
  } else {
    const rows = parseTsv(input.sourceText);
    const labels = rows[0].slice(1, 7);
    const values = labels.map((_, j) => {
      const col = rows.slice(1).map((r) => Number(r[j + 1]) || 0);
      return col.reduce((a, b) => a + b, 0) / (col.length || 1);
    });
    svg = barSvg(labels, values, input.title || "智生 · PCA 替代（样本均值）");
  }
  const file = join(input.outDir, `${input.kind}.svg`);
  await writeFile(file, svg, "utf8");
  const log = `[plot] kind=${input.kind} ms=${Date.now() - started} sandbox=no-network timeout=120s\n`;
  return { file, log };
}
