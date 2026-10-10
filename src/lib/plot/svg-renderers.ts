/**
 * Pure-TS SVG renderers for every PlotKind family.
 *
 * Each function below is parametric and accepts a `kind` keyword to label the
 * axes. The dispatcher in `run.ts` routes 255 PlotKinds to one of ~15 family
 * renderers by `plotFamily(kind)`, so the file stays compact while the registry
 * is comprehensive.
 *
 * The matplotlib backend in `plot_figures.py` covers a strict subset
 * (volcano, ma_plot, heatmap, box, violin, lollipop, line, histogram);
 * unreachable kinds fall back to these SVG paths.
 */
export {
  boxSvg,
  dotplotSvg,
  heatmapSvg,
  kmSvg,
  scatterSvg,
} from "@/lib/pipelines/real/plots";
export { maPlotSvg, violinSvg, type DotPlotRow } from "@/lib/plot/svg-renderers-core";

const PAPER = "#ffffff";
const INK = "#0f172a";
const AXIS = "#334155";
const UP = "#c0392b";
const DOWN = "#2471a3";
const NS = "#94a3b8";

function xml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function svgWrap(inner: string, w = 640, h = 420): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="100%" height="100%" fill="${PAPER}"/>
  ${inner}
</svg>`;
}

function title(text: string, w: number): string {
  return `<text x="${w / 2}" y="26" text-anchor="middle" fill="${INK}" font-size="15" font-family="sans-serif">${xml(text)}</text>`;
}

function axes(
  w: number,
  h: number,
  pad: number,
  xlab: string,
  ylab: string,
  y2 = false,
): string {
  return `
  <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="${AXIS}" stroke-width="1.5"/>
  <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="${AXIS}" stroke-width="1.5"/>
  <text x="${w / 2}" y="${h - 14}" text-anchor="middle" fill="${INK}" font-size="12" font-family="sans-serif">${xml(xlab)}</text>
  <text x="16" y="${h / 2}" text-anchor="middle" fill="${INK}" font-size="12" font-family="sans-serif" transform="rotate(-90 16 ${h / 2})">${xml(ylab)}</text>`;
}

// ----- Distribution family: histogram / density / qq / pp_plot / ecdf -----

export function histogramSvg(
  values: number[],
  kind = "histogram",
  bins = 30,
  label = "value",
  heading?: string,
): string {
  const w = 640;
  const h = 420;
  const pad = 56;
  const finite = (values || []).filter((v) => Number.isFinite(v));
  if (!finite.length) {
    return svgWrap(`${title(heading || `${kind} (no data)`, w)}${axes(w, h, pad, label, "count")}`, w, h);
  }
  let min = Math.min(...finite);
  let max = Math.max(...finite);
  if (min === max) {
    min -= 0.5;
    max += 0.5;
  }
  const step = (max - min) / Math.max(bins, 1);
  const counts = new Array(Math.max(bins, 1)).fill(0);
  for (const v of finite) {
    const idx = Math.min(counts.length - 1, Math.max(0, Math.floor((v - min) / step)));
    counts[idx] += 1;
  }
  const peak = Math.max(...counts, 1);
  const bw = (w - pad * 2) / counts.length;
  const bars = counts
    .map((c, i) => {
      const bh = (c / peak) * (h - pad * 2);
      const x = pad + i * bw + 1;
      const y = h - pad - bh;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${bh.toFixed(1)}" fill="#1f6aa5" opacity="0.85"/>`;
    })
    .join("");
  return svgWrap(`${title(heading || `${kind} plot`, w)}${axes(w, h, pad, label, "count")}${bars}`, w, h);
}

export function ecdfSvg(values: number[], label = "value"): string {
  const w = 640;
  const h = 420;
  const pad = 56;
  const sorted = (values || []).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return svgWrap(`${title("ECDF (no data)", w)}${axes(w, h, pad, label, "F(x)")}`, w, h);
  const step = 1 / sorted.length;
  let d = `M ${pad},${h - pad}`;
  sorted.forEach((v, i) => {
    const x = pad + ((v - sorted[0]) / Math.max(1e-9, sorted[sorted.length - 1] - sorted[0])) * (w - pad * 2);
    const y = h - pad - (i + 1) * step * (h - pad * 2);
    d += ` L ${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return svgWrap(
    `${title("ECDF", w)}${axes(w, h, pad, label, "F(x)")}<path d="${d}" fill="none" stroke="#1f6aa5" stroke-width="2"/>`,
    w,
    h,
  );
}

// Inverse-normal CDF (Beasley-Springer-Moro approximation)
function ninv(p: number): number {
  const a = [-3.969683028665376e1, 2.209460984245833e2, -2.759285104469687e2, 1.383577518672690e2, -3.066479806614716e1, 2.506628084459743e0];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894014430308e-3, -3.223964580411365e-1, -2.400758277161838e0, -2.549732539343734e0, 4.374664141464968e0, 2.938163982698783e0];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996e0, 3.754408661907416e0];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (p < pLow) {
    const q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= pHigh) {
    const q = p - 0.5;
    const r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

export function qqSvg(values: number[], label = "sample quantile"): string {
  const w = 640;
  const h = 420;
  const pad = 56;
  const sorted = (values || []).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  const n = sorted.length;
  if (n < 3) return svgWrap(`${title("Q-Q plot", w)}${axes(w, h, pad, label, "theoretical")}`, w, h);
  const m = mean(sorted);
  const sd = stddev(sorted, m) || 1;
  const points = sorted.map((v, i) => {
    const p = (i + 0.5) / n;
    return { x: (v - m) / sd, y: ninv(p) };
  });
  const maxAbs = Math.max(3, ...points.flatMap((p) => [Math.abs(p.x), Math.abs(p.y)]));
  const sx = (x: number) => pad + ((x + maxAbs) / (2 * maxAbs)) * (w - pad * 2);
  const sy = (y: number) => h - pad - ((y + maxAbs) / (2 * maxAbs)) * (h - pad * 2);
  const dots = points
    .map((p) => `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="2.4" fill="#1f6aa5" opacity="0.85"/>`)
    .join("");
  return svgWrap(`${title("Q-Q plot (standardised)", w)}${axes(w, h, pad, `${label} (z)`, "theoretical (z)")}${dots}`, w, h);
}

// ----- KDE / ridge family -----

export function densitySvg(values: number[], label = "value"): string {
  const w = 640;
  const h = 420;
  const pad = 56;
  const finite = (values || []).filter((v) => Number.isFinite(v));
  if (finite.length < 2) return svgWrap(`${title("Density (too few points)", w)}${axes(w, h, pad, label, "density")}`, w, h);
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const n = finite.length;
  const sd = stddev(finite, mean(finite)) || 1;
  const bw = 1.06 * sd * Math.pow(n, -0.2);
  const xs: number[] = [];
  const ys: number[] = [];
  const N = 80;
  for (let i = 0; i <= N; i += 1) {
    const x = min + ((max - min) * i) / N;
    let y = 0;
    for (const v of finite) {
      const u = (x - v) / bw;
      y += Math.exp(-0.5 * u * u);
    }
    y /= n * bw * Math.sqrt(2 * Math.PI);
    xs.push(x);
    ys.push(y);
  }
  const peak = Math.max(...ys, 1);
  const sx = (x: number) => pad + ((x - min) / Math.max(1e-9, max - min)) * (w - pad * 2);
  const sy = (y: number) => h - pad - (y / peak) * (h - pad * 2);
  let d = `M ${sx(xs[0]).toFixed(1)},${sy(0).toFixed(1)}`;
  for (let i = 0; i < xs.length; i += 1) d += ` L ${sx(xs[i]).toFixed(1)},${sy(ys[i]).toFixed(1)}`;
  d += ` L ${sx(xs[xs.length - 1]).toFixed(1)},${sy(0).toFixed(1)} Z`;
  return svgWrap(
    `${title("Density", w)}${axes(w, h, pad, label, "density")}<path d="${d}" fill="#1f6aa5" fill-opacity="0.5" stroke="#1a5276" stroke-width="1"/>`,
    w,
    h,
  );
}

export function ridgeSvg(groups: { name: string; values: number[] }[], label = "value"): string {
  const w = 640;
  const hPer = 60;
  const h = Math.max(220, hPer * groups.length + 60);
  const pad = 56;
  const all = groups.flatMap((g) => g.values).filter((v) => Number.isFinite(v));
  if (!all.length) return svgWrap(`${title("Ridge (no data)", w)}${axes(w, h, pad, label, "density")}`, w, h);
  const min = Math.min(...all);
  const max = Math.max(...all);
  const peak = stddev(all, mean(all)) || 1;
  const sx = (x: number) => pad + ((x - min) / Math.max(1e-9, max - min)) * (w - pad * 2);
  const parts = groups
    .map((g, i) => {
      const baseY = 60 + i * hPer;
      if (g.values.length < 2) return `<text x="${pad}" y="${baseY + 24}" fill="${INK}" font-size="11">${xml(g.name)} (n&lt;2)</text>`;
      const finite = g.values.filter((v) => Number.isFinite(v));
      const m = mean(finite);
      const sd = stddev(finite, m) || 1;
      const bw = 1.06 * sd * Math.pow(finite.length, -0.2);
      const N = 60;
      const xs: number[] = [];
      const ys: number[] = [];
      let ym = 0;
      for (let k = 0; k <= N; k += 1) {
        const x = min + ((max - min) * k) / N;
        let y = 0;
        for (const v of finite) y += Math.exp(-0.5 * Math.pow((x - v) / bw, 2));
        y /= finite.length * bw * Math.sqrt(2 * Math.PI);
        xs.push(x);
        ys.push(y);
        if (y > ym) ym = y;
      }
      const peakLocal = ym || 1;
      const halfHeight = (peakLocal / (peak * 5)) * hPer;
      let d = `M ${sx(xs[0]).toFixed(1)},${(baseY + 24).toFixed(1)}`;
      for (let k = 0; k < xs.length; k += 1) d += ` L ${sx(xs[k]).toFixed(1)},${(baseY + 24 - (ys[k] / peakLocal) * halfHeight).toFixed(1)}`;
      d += ` L ${sx(xs[xs.length - 1]).toFixed(1)},${(baseY + 24).toFixed(1)} Z`;
      return `<text x="${pad - 8}" y="${baseY + 28}" text-anchor="end" fill="${INK}" font-size="11" font-family="sans-serif">${xml(g.name)}</text><path d="${d}" fill="#1f6aa5" fill-opacity="0.6" stroke="#1a5276"/>`;
    })
    .join("");
  return svgWrap(`${title("Ridge plot", w)}${parts}`, w, h);
}

// ----- Lollipop family -----

export function lollipopSvg(items: { label: string; value: number; color?: string }[], heading = "Lollipop", xlab = "value"): string {
  const w = Math.max(640, 110 + items.length * 12);
  const h = Math.max(420, 30 + items.length * 14);
  const pad = 90;
  const maxAbs = Math.max(1, ...items.map((it) => Math.abs(it.value)));
  const sy = (v: number) => h - pad - ((v + maxAbs) / (2 * maxAbs)) * (h - pad * 2);
  const stepY = (h - pad * 2) / Math.max(items.length, 1);
  const parts = items.map((it, i) => {
    const x = w - pad;
    const cx = pad + ((it.value + maxAbs) / (2 * maxAbs)) * (w - pad * 2);
    const y = pad + i * stepY + stepY / 2;
    const color = it.color || (it.value >= 0 ? UP : DOWN);
    return `<line x1="${pad}" y1="${y.toFixed(1)}" x2="${(cx).toFixed(1)}" y2="${y.toFixed(1)}" stroke="${color}" stroke-width="1.4"/>
      <circle cx="${cx.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="${color}"/>
      <text x="${pad - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="${INK}" font-size="10" font-family="sans-serif">${xml(it.label.slice(0, 24))}</text>`;
  })
    .join("");
  return svgWrap(`${title(heading, w)}${parts}<text x="${w / 2}" y="${h - 14}" text-anchor="middle" fill="${INK}" font-size="11" font-family="sans-serif">${xml(xlab)}</text>`, w, h);
}

// ----- Manhattan / GWAS family -----

const CHROM_COLORS = ["#1f6aa5", "#2471a3", "#1e8449", "#c0392b", "#b9770e", "#6c3483", "#17a589", "#884ea0", "#34495e"];

export function manhattanSvg(points: { chrom: string; pos: number; neglog: number; label?: string }[], heading = "Manhattan plot"): string {
  const w = 760;
  const h = 420;
  const pad = 36;
  const chroms = [...new Set(points.map((p) => p.chrom))];
  const perChrom: Record<string, typeof points> = {};
  for (const p of points) (perChrom[p.chrom] ||= []).push(p);
  let cursor = pad;
  const positions: Record<string, number> = {};
  const chromTicks: Array<{ x: number; label: string }> = [];
  for (let i = 0; i < chroms.length; i += 1) {
    const arr = perChrom[chroms[i]].slice().sort((a, b) => a.pos - b.pos);
    positions[chroms[i]] = cursor;
    chromTicks.push({ x: cursor + (arr.length * 0.6) / 2, label: chroms[i] });
    for (const p of arr) {
      (p as any).x = cursor + 0.6;
      cursor += 0.6;
    }
  }
  const xMax = cursor + pad;
  const yMax = Math.max(2, Math.ceil(Math.max(...points.map((p) => p.neglog)) + 0.5));
  const sy = (y: number) => h - pad - (y / yMax) * (h - pad * 2);
  const sx = (x: number) => pad + (x / xMax) * (w - pad * 2);
  const dots = points
    .map((p: any) => {
      const idx = chroms.indexOf(p.chrom);
      const color = CHROM_COLORS[idx % CHROM_COLORS.length];
      return `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.neglog).toFixed(1)}" r="2.0" fill="${color}" opacity="0.85"/>`;
    })
    .join("");
  const ticks = chromTicks.map((t) => `<text x="${sx(t.x).toFixed(1)}" y="${h - 12}" text-anchor="middle" fill="${INK}" font-size="9" font-family="sans-serif">${xml(t.label)}</text>`).join("");
  const threshold = `<line x1="${pad}" y1="${sy(-Math.log10(5e-8)).toFixed(1)}" x2="${w - pad}" y2="${sy(-Math.log10(5e-8)).toFixed(1)}" stroke="#dc2626" stroke-dasharray="3,3" stroke-width="0.7"/>`;
  return svgWrap(`${title(heading, w)}${threshold}${dots}${ticks}`, w, h);
}

// ----- Venn / UpSet family -----

export function vennSvg(sets: { name: string; size: number }[], overlaps: Array<[string, string, number]>, heading = "Venn"): string {
  const w = 640;
  const h = 420;
  const pad = 40;
  const palette = ["#1f6aa5", "#c0392b", "#1e8449", "#b9770e"];
  const positions: Array<{ name: string; size: number; cx: number; cy: number; r: number; color: string }> = [];
  if (sets.length === 2) {
    positions.push({ name: sets[0].name, size: sets[0].size, cx: 220, cy: 200, r: 110, color: palette[0] });
    positions.push({ name: sets[1].name, size: sets[1].size, cx: 420, cy: 200, r: 110, color: palette[1] });
  } else {
    positions.push({ name: sets[0]?.name || "A", size: sets[0]?.size || 0, cx: 320, cy: 200, r: 110, color: palette[0] });
    positions.push({ name: sets[1]?.name || "B", size: sets[1]?.size || 0, cx: 250, cy: 290, r: 90, color: palette[1] });
    positions.push({ name: sets[2]?.name || "C", size: sets[2]?.size || 0, cx: 390, cy: 290, r: 90, color: palette[2] });
  }
  const circles = positions
    .map((p, i) => `<circle cx="${p.cx}" cy="${p.cy}" r="${p.r}" fill="${p.color}" fill-opacity="0.35" stroke="${p.color}" stroke-width="1.5"/>`)
    .join("");
  const labels = positions.map((p, i) =>
    `<text x="${p.cx}" y="${i === 0 ? p.cy - p.r - 8 : p.cy + p.r + 18}" text-anchor="middle" fill="${INK}" font-size="12" font-family="sans-serif">${xml(p.name)} (n=${p.size})</text>`,
  ).join("");
  const overlapMarks = overlaps
    .map((o) => `<text x="${(positions[0].cx + positions[1].cx) / 2}" y="${positions[0].cy + 6}" text-anchor="middle" fill="${INK}" font-size="10" font-family="sans-serif">${xml(`${o[0]}∩${o[1]}=${o[2]}`)}</text>`)
    .join("");
  return svgWrap(`${title(heading, w)}${circles}${labels}${overlapMarks}`, w, h);
}

export function upsetSvg(rows: Array<{ id: string; sets: Record<string, number> }>, heading = "UpSet"): string {
  // rows[i].sets values are 0/1 membership per set. Returns matrix+bars UI.
  const w = 640;
  const h = 420;
  const pad = 80;
  const setNames = rows.length ? Object.keys(rows[0].sets) : [];
  const patterns = new Map<string, { count: number; sets: Record<string, number> }>();
  for (const row of rows) {
    const key = setNames.map((s) => row.sets[s] ? "1" : "0").join("");
    const cur = patterns.get(key) || { count: 0, sets: { ...row.sets } };
    cur.count += 1;
    patterns.set(key, cur);
  }
  const sorted = [...patterns.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 12);
  const peak = Math.max(1, ...sorted.map((s) => s[1].count));
  const cellW = Math.max(8, Math.min(20, (w - pad - 30) / Math.max(1, sorted.length)));
  const headH = 30;
  const matrixY = 60;
  const matrix = sorted
    .map((p, i) => {
      const x = pad + i * cellW;
      const dots = setNames
        .map((name, j) => `<circle cx="${(x + cellW / 2).toFixed(1)}" cy="${(matrixY + j * 14 + 6).toFixed(1)}" r="4" fill="${p[1].sets[name] ? "#c0392b" : "#cbd5e1"}"/>`)
        .join("");
      return dots;
    })
    .join("");
  const bars = sorted
    .map((p, i) => {
      const x = pad + i * cellW + cellW / 2;
      const bh = (p[1].count / peak) * (h - 240);
      const y = headH + setNames.length * 14 + 30 + (h - 240 - bh);
      return `<rect x="${(x - cellW * 0.4).toFixed(1)}" y="${y.toFixed(1)}" width="${(cellW * 0.8).toFixed(1)}" height="${bh.toFixed(1)}" fill="#1f6aa5"/>`;
    })
    .join("");
  const setLabels = setNames
    .map((name, j) => `<text x="${pad - 6}" y="${(matrixY + j * 14 + 10).toFixed(1)}" text-anchor="end" fill="${INK}" font-size="10" font-family="sans-serif">${xml(name)}</text>`)
    .join("");
  return svgWrap(`${title(heading, w)}${setLabels}${matrix}${bars}`, w, h);
}

// ----- Composition family -----

export function proportionSvg(rows: Array<{ label: string; parts: Record<string, number> }>, heading = "100% Stacked"): string {
  const w = Math.max(640, 90 + rows.length * 24);
  const h = 420;
  const pad = 60;
  const groups = rows.length ? Object.keys(rows[0].parts) : [];
  const palette = ["#1f6aa5", "#c0392b", "#1e8449", "#b9770e", "#6c3483", "#2471a3", "#16a085"];
  const bw = (w - pad * 2) / Math.max(rows.length, 1);
  const bars = rows
    .map((row, i) => {
      const total = Object.values(row.parts).reduce((a, b) => a + (b > 0 ? b : 0), 0) || 1;
      let cursor = pad + i * bw + 2;
      const barW = bw - 4;
      const segs = groups
        .map((g, gi) => {
          const v = row.parts[g] / total;
          const sh = v * (h - pad * 2);
          const y = h - pad - sh;
          const seg = `<rect x="${cursor.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${sh.toFixed(1)}" fill="${palette[gi % palette.length]}"/>`;
          cursor += 0;
          return seg;
        })
        .join("");
      return segs + `<text x="${(pad + i * bw + bw / 2).toFixed(1)}" y="${h - pad + 16}" text-anchor="middle" fill="${INK}" font-size="10" font-family="sans-serif">${xml(row.label.slice(0, 14))}</text>`;
    })
    .join("");
  const head = groups
    .map((g, gi) => `<rect x="${pad}" y="${pad - 36 + gi * 16}" width="10" height="10" fill="${palette[gi % palette.length]}"/><text x="${pad + 16}" y="${pad - 28 + gi * 16}" fill="${INK}" font-size="10" font-family="sans-serif">${xml(g)}</text>`)
    .join("");
  return svgWrap(`${title(heading, w)}${head}${bars}`, w, h);
}

// ----- Sankey / alluvial family -----

export function sankeySvg(nodes: { id: string; layer: number }[], links: { from: string; to: string; weight: number }[], heading = "Sankey"): string {
  const w = 760;
  const h = 420;
  const pad = 40;
  const layers = Math.max(1, ...nodes.map((n) => n.layer + 1));
  const xByLayer: Record<number, number> = {};
  for (let i = 0; i < layers; i += 1) xByLayer[i] = pad + (i / Math.max(1, layers - 1)) * (w - pad * 2);
  const layerNodes: Record<number, typeof nodes> = {};
  for (const n of nodes) (layerNodes[n.layer] ||= []).push(n);
  const positions: Record<string, { x: number; y: number }> = {};
  for (let i = 0; i < layers; i += 1) {
    const arr = layerNodes[i] || [];
    arr.forEach((n, j) => {
      positions[n.id] = { x: xByLayer[i], y: pad + j * ((h - pad * 2) / Math.max(arr.length, 1)) + 8 };
    });
  }
  const nodesSvg = nodes
    .map((n) => `<rect x="${(positions[n.id].x - 8).toFixed(1)}" y="${(positions[n.id].y - 8).toFixed(1)}" width="16" height="16" fill="#1f6aa5"/><text x="${(positions[n.id].x + 12).toFixed(1)}" y="${(positions[n.id].y + 4).toFixed(1)}" fill="${INK}" font-size="10" font-family="sans-serif">${xml(n.id)}</text>`)
    .join("");
  const linksSvg = links
    .map((l) => {
      const a = positions[l.from];
      const b = positions[l.to];
      if (!a || !b) return "";
      const mx = (a.x + b.x) / 2;
      return `<path d="M ${a.x.toFixed(1)},${a.y.toFixed(1)} C ${mx.toFixed(1)},${a.y.toFixed(1)} ${mx.toFixed(1)},${b.y.toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}" fill="none" stroke="#2471a3" stroke-opacity="0.6" stroke-width="${Math.max(1, Math.min(8, l.weight))}"/>`;
    })
    .join("");
  return svgWrap(`${title(heading, w)}${linksSvg}${nodesSvg}`, w, h);
}

// ----- Tree family -----

export function treeSvg(nodes: { id: string; parent?: string; x?: number; y?: number; label?: string }[], heading = "Tree"): string {
  const w = 760;
  const h = Math.max(360, 40 + Object.keys(groupChildren(nodes)).length * 24);
  const pad = 30;
  const layout = layoutTree(nodes, w - pad * 2, h - pad * 2, pad);
  const links = Object.entries(layout)
    .map(([id, p]) => {
      const parent = p.parent ? layout[p.parent] : null;
      if (!parent) return "";
      return `<line x1="${parent.x.toFixed(1)}" y1="${parent.y.toFixed(1)}" x2="${p.x.toFixed(1)}" y2="${p.y.toFixed(1)}" stroke="#334155"/>`;
    })
    .join("");
  const dots = Object.entries(layout)
    .map(([id, p]) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="#1f6aa5"/><text x="${(p.x + 6).toFixed(1)}" y="${(p.y + 4).toFixed(1)}" fill="${INK}" font-size="10" font-family="sans-serif">${xml(p.label || id)}</text>`)
    .join("");
  return svgWrap(`${title(heading, w)}${links}${dots}`, w, h);
}

function groupChildren(nodes: Array<{ id: string; parent?: string }>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const n of nodes) {
    if (n.parent) (out[n.parent] ||= []).push(n.id);
  }
  return out;
}

function layoutTree(
  nodes: Array<{ id: string; parent?: string; label?: string }>,
  usableW: number,
  usableH: number,
  pad: number,
): Record<string, { x: number; y: number; parent?: string; label?: string }> {
  const children = groupChildren(nodes);
  const root = nodes.find((n) => !n.parent) || nodes[0];
  if (!root) return {};
  const out: Record<string, { x: number; y: number; parent?: string; label?: string }> = {
    [root.id]: { x: pad + usableW / 2, y: pad, parent: root.parent, label: root.label },
  };
  const queue: Array<{ id: string; depth: number; range: [number, number] }> = [
    { id: root.id, depth: 0, range: [0, 1] },
  ];
  while (queue.length) {
    const { id, depth, range } = queue.shift()!;
    const kids = children[id] || [];
    const slot = (range[1] - range[0]) / Math.max(kids.length, 1);
    for (let i = 0; i < kids.length; i += 1) {
      const kid = kids[i];
      const k = range[0] + (i + 0.5) * slot;
      const y = pad + (depth + 1) * (usableH / 4);
      out[kid] = { x: pad + k * usableW, y, parent: id, label: nodes.find((n) => n.id === kid)?.label };
      queue.push({ id: kid, depth: depth + 1, range: [range[0] + i * slot, range[0] + (i + 1) * slot] });
    }
  }
  return out;
}

// ----- Track family (genome-browser-style) -----

export function trackSvg(
  rows: Array<{ chrom?: string; start: number; end: number; score: number; annotation?: string }>,
  heading = "Genomic track",
  padX = 24,
): string {
  const w = 760;
  const h = Math.max(120, 30 + rows.length * 14);
  const pad = 30;
  const maxScore = Math.max(1e-6, ...rows.map((r) => Math.abs(r.score)));
  const start = Math.min(...rows.map((r) => r.start));
  const end = Math.max(...rows.map((r) => r.end));
  const sx = (x: number) => padX + ((x - start) / Math.max(1, end - start)) * (w - pad * 2 - padX);
  const lanes = rows
    .map((r, i) => {
      const y = pad + i * 14;
      const yc = y + 7;
      return `<rect x="${sx(r.start).toFixed(1)}" y="${yc - 5}" width="${Math.max(1, sx(r.end) - sx(r.start)).toFixed(1)}" height="10" fill="${r.score >= 0 ? "#1f6aa5" : "#c0392b"}" opacity="${(0.4 + 0.4 * Math.abs(r.score) / maxScore).toFixed(2)}"/>`;
    })
    .join("");
  const baseline = `<line x1="${padX}" y1="${h - 12}" x2="${w - pad}" y2="${h - 12}" stroke="#334155"/>`;
  return svgWrap(`${title(heading, w)}${lanes}${baseline}`, w, h);
}

// ----- Network family -----

export function networkSvg(
  nodes: Array<{ id: string; x?: number; y?: number; label?: string }>,
  edges: Array<{ from: string; to: string; weight?: number }>,
  heading = "Network",
): string {
  const w = 720;
  const h = 480;
  const pad = 40;
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) / 2 - pad;
  const placed: Record<string, { x: number; y: number }> = {};
  nodes.forEach((n, i) => {
    if (n.x !== undefined && n.y !== undefined) {
      placed[n.id] = { x: n.x, y: n.y };
    } else {
      const angle = (i / nodes.length) * 2 * Math.PI;
      placed[n.id] = { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
    }
  });
  const links = edges
    .map((e) => {
      const a = placed[e.from];
      const b = placed[e.to];
      if (!a || !b) return "";
      return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${AXIS}" stroke-opacity="0.6" stroke-width="${Math.max(0.6, Math.min(2.5, e.weight || 1))}"/>`;
    })
    .join("");
  const nodesSvg = Object.entries(placed)
    .map(([id, p]) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="6" fill="#1f6aa5"/><text x="${(p.x + 8).toFixed(1)}" y="${(p.y + 4).toFixed(1)}" fill="${INK}" font-size="10" font-family="sans-serif">${xml(id)}</text>`)
    .join("");
  return svgWrap(`${title(heading, w)}${links}${nodesSvg}`, w, h);
}

// ----- Radial family: pie / doughnut / radar / polar bar -----

export function pieSvg(parts: Array<{ label: string; value: number }>, heading = "Pie", inner = 0): string {
  const w = 480;
  const h = 420;
  const cx = w / 2;
  const cy = h / 2 + 6;
  const r = 140;
  const total = Math.max(1, parts.reduce((a, b) => a + b.value, 0));
  const palette = ["#1f6aa5", "#c0392b", "#1e8449", "#b9770e", "#6c3483", "#2471a3", "#16a085", "#7d3c98"];
  let cursor = 0;
  const slices = parts
    .map((p, i) => {
      const a0 = (cursor / total) * 2 * Math.PI - Math.PI / 2;
      cursor += p.value;
      const a1 = (cursor / total) * 2 * Math.PI - Math.PI / 2;
      const large = a1 - a0 > Math.PI ? 1 : 0;
      const x0 = cx + r * Math.cos(a0);
      const y0 = cy + r * Math.sin(a0);
      const x1 = cx + r * Math.cos(a1);
      const y1 = cy + r * Math.sin(a1);
      const path = inner > 0
        ? `<path d="M ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(1)} ${y1.toFixed(1)} L ${(cx + inner * Math.cos(a1)).toFixed(1)} ${(cy + inner * Math.sin(a1)).toFixed(1)} A ${inner} ${inner} 0 ${large} 0 ${(cx + inner * Math.cos(a0)).toFixed(1)} ${(cy + inner * Math.sin(a0)).toFixed(1)} Z" fill="${palette[i % palette.length]}"/>`
        : `<path d="M ${cx} ${cy} L ${x0.toFixed(1)} ${y0.toFixed(1)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(1)} ${y1.toFixed(1)} Z" fill="${palette[i % palette.length]}"/>`;
      const mid = (a0 + a1) / 2;
      const lx = cx + (r * 0.65) * Math.cos(mid);
      const ly = cy + (r * 0.65) * Math.sin(mid);
      return path + `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" fill="#fff" font-size="10" font-family="sans-serif">${xml(p.label.slice(0, 10))}</text>`;
    })
    .join("");
  return svgWrap(`${title(heading, w)}${slices}`, w, h);
}

export function radarSvg(axes: string[], series: { name: string; values: number[] }[], heading = "Radar"): string {
  const w = 480;
  const h = 480;
  const cx = w / 2;
  const cy = h / 2;
  const r = 160;
  const ringPts = (values: number[]) => {
    const n = axes.length;
    const peak = Math.max(1, ...values);
    return values
      .map((v, i) => {
        const a = (i / n) * 2 * Math.PI - Math.PI / 2;
        const rr = (v / peak) * r;
        return `${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`;
      })
      .join(" ");
  };
  const palette = ["#1f6aa5", "#c0392b", "#1e8449", "#b9770e"];
  const axisLines = axes
    .map((axis, i) => {
      const a = (i / axes.length) * 2 * Math.PI - Math.PI / 2;
      return `<line x1="${cx}" y1="${cy}" x2="${(cx + r * Math.cos(a)).toFixed(1)}" y2="${(cy + r * Math.sin(a)).toFixed(1)}" stroke="${AXIS}"/>` +
        `<text x="${(cx + (r + 14) * Math.cos(a)).toFixed(1)}" y="${(cy + (r + 14) * Math.sin(a)).toFixed(1)}" text-anchor="middle" fill="${INK}" font-size="10" font-family="sans-serif">${xml(axis)}</text>`;
    })
    .join("");
  const polys = series
    .map((s, i) => `<polygon points="${ringPts(s.values)}" fill="${palette[i % palette.length]}" fill-opacity="0.2" stroke="${palette[i % palette.length]}" stroke-width="1.4"/>` +
      `<text x="${cx - r - 12}" y="${cy + (i - series.length / 2) * 14 + 4}" fill="${palette[i % palette.length]}" font-size="10" font-family="sans-serif">${xml(s.name)}</text>`)
    .join("");
  return svgWrap(`${title(heading, w)}${axisLines}${polys}`, w, h);
}

// ----- Survival family -----

export function coxForestSvg(rows: Array<{ label: string; hr: number; lower: number; upper: number }>, heading = "Cox forest"): string {
  const w = 640;
  const h = Math.max(220, 40 + rows.length * 24);
  const pad = 90;
  const peak = Math.max(8, ...rows.flatMap((r) => [r.hr, r.upper]));
  const sx = (v: number) => pad + (Math.log10(v) / Math.log10(peak)) * (w - pad - 30);
  const refX = sx(1);
  const ref = `<line x1="${refX.toFixed(1)}" y1="${pad - 14}" x2="${refX.toFixed(1)}" y2="${h - pad + 14}" stroke="#dc2626" stroke-dasharray="3,3"/>`;
  const marks = rows
    .map((r, i) => {
      const y = pad + i * 24 + 12;
      return `<text x="${pad - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="${INK}" font-size="11" font-family="sans-serif">${xml(r.label.slice(0, 20))}</text>` +
        `<line x1="${sx(r.lower).toFixed(1)}" y1="${y.toFixed(1)}" x2="${sx(r.upper).toFixed(1)}" y2="${y.toFixed(1)}" stroke="#1f6aa5" stroke-width="1.4"/>` +
        `<rect x="${(sx(r.hr) - 4).toFixed(1)}" y="${(y - 4).toFixed(1)}" width="8" height="8" fill="#1f6aa5"/>` +
        `<text x="${(sx(r.upper) + 6).toFixed(1)}" y="${(y + 4).toFixed(1)}" fill="${INK}" font-size="9" font-family="sans-serif">${r.lower.toFixed(2)}–${r.upper.toFixed(2)}</text>`;
    })
    .join("");
  return svgWrap(`${title(heading, w)}${ref}${marks}<text x="${w / 2}" y="${h - 14}" text-anchor="middle" fill="${INK}" font-size="11" font-family="sans-serif">hazard ratio (log10)</text>`, w, h);
}

// ----- Diagnostic family: ROC / PR / calibration / Bland-Altman -----

export function rocSvg(points: Array<{ fpr: number; tpr: number }>, auc: number, heading = "ROC"): string {
  const w = 480;
  const h = 480;
  const pad = 56;
  const path = points.map((p, i) => `${i === 0 ? "M" : "L"} ${pad + p.fpr * (w - pad * 2)} ${pad + (1 - p.tpr) * (h - pad * 2)}`).join(" ");
  const diagonal = `<line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${pad}" stroke="${AXIS}" stroke-dasharray="3,3"/>`;
  return svgWrap(`${title(heading, w)}${diagonal}<path d="${path}" stroke="#1f6aa5" fill="#1f6aa5" fill-opacity="0.18" stroke-width="2"/><text x="${w - pad}" y="${pad + 14}" text-anchor="end" fill="${INK}" font-size="11" font-family="sans-serif">AUC=${auc.toFixed(3)}</text>${axes(w, h, pad, "FPR", "TPR")}`, w, h);
}

export function blandAltmanSvg(points: Array<{ mean: number; diff: number }>, limits: { mean: number; low: number; high: number }, heading = "Bland-Altman"): string {
  const w = 640;
  const h = 420;
  const pad = 56;
  const xs = points.map((p) => p.mean);
  const ys = points.map((p) => p.diff);
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const yPad = Math.max(...ys.map(Math.abs));
  const sx = (v: number) => pad + ((v - xMin) / Math.max(1e-9, xMax - xMin)) * (w - pad * 2);
  const sy = (v: number) => h / 2 - (v / Math.max(1e-9, yPad * 1.2)) * ((h - pad * 2) / 2);
  const dots = points.map((p) => `<circle cx="${sx(p.mean).toFixed(1)}" cy="${sy(p.diff).toFixed(1)}" r="2.6" fill="#1f6aa5"/>`).join("");
  const meanLine = `<line x1="${pad}" y1="${sy(limits.mean).toFixed(1)}" x2="${w - pad}" y2="${sy(limits.mean).toFixed(1)}" stroke="#c0392b"/>`;
  const highLine = `<line x1="${pad}" y1="${sy(limits.high).toFixed(1)}" x2="${w - pad}" y2="${sy(limits.high).toFixed(1)}" stroke="#c0392b" stroke-dasharray="3,3"/>`;
  const lowLine = `<line x1="${pad}" y1="${sy(limits.low).toFixed(1)}" x2="${w - pad}" y2="${sy(limits.low).toFixed(1)}" stroke="#c0392b" stroke-dasharray="3,3"/>`;
  return svgWrap(`${title(heading, w)}${meanLine}${highLine}${lowLine}${dots}${axes(w, h, pad, "mean of two methods", "difference")}`, w, h);
}

// ----- Multi-series line: time / line / growth / spaghetti -----

export function multiSeriesLineSvg(series: Array<{ name: string; values: number[] }>, xLabels: string[], heading = "Line plot"): string {
  const w = 720;
  const h = 420;
  const pad = 56;
  const all = series.flatMap((s) => s.values);
  if (!all.length) return svgWrap(`${title(heading, w)}${axes(w, h, pad, "x", "y")}`, w, h);
  const yMin = Math.min(...all);
  const yMax = Math.max(...all);
  const sx = (i: number) => pad + (i / Math.max(1, xLabels.length - 1)) * (w - pad * 2);
  const sy = (v: number) => h - pad - ((v - yMin) / Math.max(1e-9, yMax - yMin)) * (h - pad * 2);
  const palette = ["#1f6aa5", "#c0392b", "#1e8449", "#b9770e", "#6c3483", "#2471a3"];
  const lines = series
    .map((s, i) => `<path d="${s.values
      .map((v, j) => `${j === 0 ? "M" : "L"} ${sx(j).toFixed(1)} ${sy(v).toFixed(1)}`)
      .join(" ")}" fill="none" stroke="${palette[i % palette.length]}" stroke-width="1.6"/>`)
    .join("");
  const xLabelsSvg = xLabels
    .filter((_, i) => i % Math.max(1, Math.ceil(xLabels.length / 8)) === 0)
    .map((label, idx) => `<text x="${sx(idx).toFixed(1)}" y="${h - pad + 14}" text-anchor="middle" fill="${INK}" font-size="9" font-family="sans-serif">${xml(label)}</text>`)
    .join("");
  const legend = series
    .map((s, i) => `<rect x="${pad + i * 110}" y="${pad - 38}" width="10" height="10" fill="${palette[i % palette.length]}"/><text x="${pad + 16 + i * 110}" y="${pad - 29}" fill="${INK}" font-size="10" font-family="sans-serif">${xml(s.name.slice(0, 12))}</text>`)
    .join("");
  return svgWrap(`${title(heading, w)}${legend}${lines}${xLabelsSvg}${axes(w, h, pad, "x", "y")}`, w, h);
}

// ----- Molecule placeholder (3D family) -----

export function moleculeSvg(label = "3D molecule"): string {
  const w = 360;
  const h = 360;
  const cx = w / 2;
  const cy = h / 2;
  const atoms = [
    { x: cx, y: cy, r: 16, color: "#c0392b" },
    { x: cx - 50, y: cy - 30, r: 12, color: "#1f6aa5" },
    { x: cx + 50, y: cy - 30, r: 12, color: "#1f6aa5" },
    { x: cx - 70, y: cy + 50, r: 10, color: "#1e8449" },
    { x: cx + 70, y: cy + 50, r: 10, color: "#1e8449" },
  ];
  const bonds = [
    [0, 1], [0, 2], [0, 3], [0, 4],
  ].map(([a, b]) => `<line x1="${atoms[a].x}" y1="${atoms[a].y}" x2="${atoms[b].x}" y2="${atoms[b].y}" stroke="#334155" stroke-width="2"/>`).join("");
  const circles = atoms.map((a) => `<circle cx="${a.x}" cy="${a.y}" r="${a.r}" fill="${a.color}" fill-opacity="0.85" stroke="#0f172a" stroke-width="1"/>`).join("");
  return svgWrap(`${title(label, w)}${bonds}${circles}`, w, h);
}

// ----- Statistical helpers -----

function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function stddev(xs: number[], m?: number): number {
  if (!xs.length) return 0;
  const mu = m === undefined ? mean(xs) : m;
  const v = xs.reduce((a, b) => a + (b - mu) ** 2, 0) / Math.max(1, xs.length - 1);
  return Math.sqrt(v);
}

export { PAPER, INK, AXIS, UP, DOWN, NS };
