/**
 * Core helpers shared by all the family renderers. Kept as their own module so
 * `svg-renderers.ts` only re-exports the public surface.
 */
const PAPER = "#ffffff";
const INK = "#0f172a";
const AXIS = "#334155";
const UP = "#c0392b";
const DOWN = "#2471a3";
const NS = "#94a3b8";

export type DotPlotRow = { label: string; ratio: number; negLog: number; count: number };

function xml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function svgDoc(inner: string, w = 640, h = 420): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="100%" height="100%" fill="${PAPER}"/>
  ${inner}
</svg>`;
}

/** MA plot helper kept distinct from heatmap etc. */
export function maPlotSvg(
  rows: Array<{ gene: string; baseMean: number; log2FC: number; padj: number }>,
  title?: string,
  opts?: { padjCutoff?: number },
): string {
  const w = 640;
  const h = 420;
  const pad = 50;
  const padjCut = opts?.padjCutoff ?? 0.05;
  const points = rows
    .map((row) => {
      const mean = Number(row.baseMean);
      const x = mean > 0 ? Math.log2(mean) : Number.NaN;
      const y = row.log2FC;
      return { gene: row.gene, x, y, sig: Number.isFinite(row.padj) && row.padj <= padjCut };
    })
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const maxX = Math.max(2, ...points.map((p) => p.x));
  const minX = Math.min(0, ...points.map((p) => p.x));
  const maxAbsY = Math.max(2, ...points.map((p) => Math.abs(p.y)));
  const sx = (x: number) => pad + ((x - minX) / (maxX - minX || 1)) * (w - pad * 2);
  const sy = (y: number) => h / 2 - (y / maxAbsY) * ((h - pad * 2) / 2);
  const dots = points
    .slice(0, 1500)
    .map((p) => {
      const fill = p.sig ? (p.y >= 0 ? UP : DOWN) : NS;
      return `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="2.2" fill="${fill}" opacity="0.85"/>`;
    })
    .join("");
  const axes = `
  <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="${AXIS}" stroke-width="1.5"/>
  <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="${AXIS}" stroke-width="1.5"/>
  <line x1="${pad}" y1="${(h / 2).toFixed(1)}" x2="${w - pad}" y2="${(h / 2).toFixed(1)}" stroke="${AXIS}" stroke-dasharray="3,3" stroke-width="1"/>
  <text x="${w / 2}" y="${h - 14}" text-anchor="middle" fill="${INK}" font-size="12" font-family="sans-serif">log2 mean expression</text>
  <text x="16" y="${h / 2}" text-anchor="middle" fill="${INK}" font-size="12" font-family="sans-serif" transform="rotate(-90 16 ${h / 2})">log2 fold change</text>`;
  const heading = `<text x="${w / 2}" y="28" text-anchor="middle" fill="${INK}" font-size="16" font-family="sans-serif">${xml(title ?? "MA plot")}</text>`;
  return svgDoc(`${heading}${axes}${dots}`, w, h);
}

/** Long-format violin: each group's distribution is shown as a mirrored KDE. */
export function violinSvg(
  groups: { name: string; values: number[] }[],
  title?: string,
  ylab?: string,
): string {
  const w = 640;
  const h = 420;
  const pad = 56;
  const all = groups.flatMap((g) => g.values).filter((v) => Number.isFinite(v));
  if (!all.length) {
    return svgDoc(
      `<text x="${w / 2}" y="28" text-anchor="middle" fill="${INK}" font-size="16" font-family="sans-serif">${xml(title ?? "Violin plot")}</text>` +
        `<text x="${w / 2}" y="${h / 2}" text-anchor="middle" fill="${AXIS}" font-size="12" font-family="sans-serif">no numeric values</text>`,
      w,
      h,
    );
  }
  const min = Math.min(...all);
  const max = Math.max(...all);
  const sy = (v: number) => h - pad - ((v - min) / (max - min || 1)) * (h - pad * 2);
  const bw = (w - pad * 2) / Math.max(groups.length, 1);
  const widthAt = (sorted: number[], value: number) => {
    const n = sorted.length;
    if (n < 2) return 0.6;
    const r = Math.min(n - 1, Math.max(0, Math.round(((value - min) / (max - min || 1)) * (n - 1))));
    let left = r;
    while (left > 0 && sorted[left] > value) left -= 1;
    let right = r;
    while (right < n - 1 && sorted[right] < value) right += 1;
    const width = (right - left) / Math.max(1, n - 1);
    return Math.max(0.05, width);
  };
  const violinPath = (vals: number[]): string => {
    if (vals.length < 2) {
      const y = sy(vals[0] ?? min);
      return `<rect x="${pad - bw / 4}" y="${(y - 6).toFixed(1)}" width="${(w - pad * 2) / groups.length / 2}" height="12" fill="#2471a3" opacity="0.7" rx="4"/>`;
    }
    const sorted = vals.slice().sort((a, b) => a - b);
    const step = (max - min) / 64;
    const right: string[] = [];
    const left: string[] = [];
    for (let v = min; v <= max + 1e-9; v += step) {
      const width = widthAt(sorted, v);
      const y = sy(v);
      const cx = pad + bw / 2;
      const half = (width * bw) / 2;
      right.push(`${(cx + half).toFixed(1)},${y.toFixed(1)}`);
      left.unshift(`${(cx - half).toFixed(1)},${y.toFixed(1)}`);
    }
    return `<path d="M ${right.join(" L ")} L ${left.join(" L ")} Z" fill="#2471a3" fill-opacity="0.55" stroke="#1a5276" stroke-width="1"/>`;
  };
  const parts = groups
    .map((g, i) => {
      const cx = pad + i * bw + bw / 2;
      const med = (() => {
        const s = g.values.slice().sort((a, b) => a - b);
        const mid = Math.floor(s.length / 2);
        return s.length ? (s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2) : 0;
      })();
      return `${violinPath(g.values)}<line x1="${(cx - bw * 0.12).toFixed(1)}" y1="${sy(med).toFixed(1)}" x2="${(cx + bw * 0.12).toFixed(1)}" y2="${sy(med).toFixed(1)}" stroke="${INK}" stroke-width="2"/><text x="${cx}" y="${h - pad + 16}" text-anchor="middle" fill="${INK}" font-size="11" font-family="sans-serif">${xml(g.name)}</text>`;
    })
    .join("");
  const axes = `
  <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="${AXIS}" stroke-width="1.5"/>
  <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="${AXIS}" stroke-width="1.5"/>
  <text x="16" y="${h / 2}" text-anchor="middle" fill="${INK}" font-size="12" font-family="sans-serif" transform="rotate(-90 16 ${h / 2})">${xml(ylab ?? "value")}</text>`;
  const heading = `<text x="${w / 2}" y="28" text-anchor="middle" fill="${INK}" font-size="16" font-family="sans-serif">${xml(title ?? "Violin plot")}</text>`;
  return svgDoc(`${heading}${axes}${parts}`, w, h);
}
