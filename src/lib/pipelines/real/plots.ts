import { xml } from "@/lib/pipelines/real/tables";
import type { KmPoint } from "@/lib/pipelines/real/stats";

const PAPER = "#ffffff";
const INK = "#0f172a";
const AXIS = "#334155";

export function svgDoc(inner: string, w = 720, h = 460): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="100%" height="100%" fill="${PAPER}"/>
  ${inner}
</svg>`;
}

function title(text: string, w: number): string {
  return `<text x="${w / 2}" y="26" text-anchor="middle" fill="${INK}" font-size="15" font-family="sans-serif">${xml(text)}</text>`;
}

export function heatmapSvg(rowLabels: string[], colLabels: string[], z: number[][], heading: string): string {
  const w = Math.max(640, 120 + colLabels.length * 28);
  const h = Math.max(420, 80 + rowLabels.length * 16);
  const left = 110;
  const top = 48;
  const cw = Math.min(22, (w - left - 20) / Math.max(1, colLabels.length));
  const rh = Math.min(14, (h - top - 36) / Math.max(1, rowLabels.length));
  const cells = z
    .map((row, i) =>
      row
        .map((v, j) => {
          const t = Math.max(-2.5, Math.min(2.5, v));
          const color = t >= 0 ? `rgb(${220}, ${Math.round(220 - t * 70)}, ${Math.round(220 - t * 70)})` : `rgb(${Math.round(220 + t * 70)}, ${Math.round(220 + t * 50)}, 230)`;
          return `<rect x="${(left + j * cw).toFixed(1)}" y="${(top + i * rh).toFixed(1)}" width="${cw - 1}" height="${rh - 1}" fill="${color}"/>`;
        })
        .join(""),
    )
    .join("");
  const rl = rowLabels
    .map((lab, i) => `<text x="${left - 4}" y="${top + i * rh + rh * 0.8}" text-anchor="end" fill="${INK}" font-size="8" font-family="sans-serif">${xml(lab.slice(0, 14))}</text>`)
    .join("");
  const cl = colLabels
    .map(
      (lab, j) =>
        `<text x="${left + j * cw + 2}" y="${top + rowLabels.length * rh + 12}" fill="${INK}" font-size="8" font-family="sans-serif" transform="rotate(50 ${left + j * cw + 2} ${top + rowLabels.length * rh + 12})">${xml(lab.slice(0, 10))}</text>`,
    )
    .join("");
  return svgDoc(`${title(heading, w)}${cells}${rl}${cl}`, w, h + 40);
}

export function scatterSvg(
  points: { x: number; y: number; color: string; label?: string }[],
  heading: string,
  xlab: string,
  ylab: string,
): string {
  const w = 680;
  const h = 460;
  const pad = 56;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const sx = (x: number) => pad + ((x - minX) / (maxX - minX || 1)) * (w - pad * 2);
  const sy = (y: number) => h - pad - ((y - minY) / (maxY - minY || 1)) * (h - pad * 2);
  const dots = points
    .map((p) => `<circle cx="${sx(p.x).toFixed(1)}" cy="${sy(p.y).toFixed(1)}" r="3.2" fill="${p.color}" opacity="0.9"/>`)
    .join("");
  return svgDoc(
    `${title(heading, w)}
     <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="${AXIS}"/>
     <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="${AXIS}"/>
     <text x="${w / 2}" y="${h - 16}" text-anchor="middle" fill="${INK}" font-size="12" font-family="sans-serif">${xml(xlab)}</text>
     <text x="16" y="${h / 2}" fill="${INK}" font-size="12" font-family="sans-serif" transform="rotate(-90 16 ${h / 2})">${xml(ylab)}</text>
     ${dots}`,
    w,
    h,
  );
}

export function kmSvg(series: { name: string; color: string; curve: KmPoint[] }[], heading: string): string {
  const w = 680;
  const h = 460;
  const pad = 56;
  const maxT = Math.max(1, ...series.flatMap((s) => s.curve.map((p) => p.time)));
  const sx = (t: number) => pad + (t / maxT) * (w - pad * 2);
  const sy = (s: number) => h - pad - s * (h - pad * 2);
  const paths = series
    .map((s) => {
      const d = s.curve.map((p, i) => `${i === 0 ? "M" : "L"}${sx(p.time).toFixed(1)},${sy(p.survival).toFixed(1)}`).join(" ");
      return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2"/>`;
    })
    .join("");
  const legend = series
    .map((s, i) => `<text x="${pad}" y="${36 + i * 14}" fill="${s.color}" font-size="11" font-family="sans-serif">${xml(s.name)}</text>`)
    .join("");
  return svgDoc(
    `${title(heading, w)}${legend}
     <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="${AXIS}"/>
     <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="${AXIS}"/>
     <text x="${w / 2}" y="${h - 16}" text-anchor="middle" fill="${INK}" font-size="12" font-family="sans-serif">time</text>
     <text x="16" y="${h / 2}" fill="${INK}" font-size="12" font-family="sans-serif" transform="rotate(-90 16 ${h / 2})">survival</text>
     ${paths}`,
    w,
    h,
  );
}

export function dotplotSvg(rows: { label: string; ratio: number; negLog: number; count: number }[], heading: string): string {
  const top = rows.slice(0, 15);
  const w = 760;
  const h = 80 + top.length * 26;
  const left = 280;
  const maxR = Math.max(...top.map((r) => r.ratio), 0.01);
  const maxN = Math.max(...top.map((r) => r.negLog), 1);
  const marks = top
    .map((r, i) => {
      const y = 50 + i * 26;
      const x = left + (r.ratio / maxR) * (w - left - 40);
      const radius = 4 + (r.count / Math.max(...top.map((t) => t.count), 1)) * 8;
      const color = `rgb(${Math.round(40 + (r.negLog / maxN) * 180)}, 70, 120)`;
      return `<text x="${left - 8}" y="${y + 4}" text-anchor="end" fill="${INK}" font-size="11" font-family="sans-serif">${xml(r.label.slice(0, 36))}</text>
        <circle cx="${x.toFixed(1)}" cy="${y}" r="${radius.toFixed(1)}" fill="${color}" opacity="0.9"/>`;
    })
    .join("");
  return svgDoc(`${title(heading, w)}${marks}<text x="${(left + w) / 2}" y="${h - 12}" text-anchor="middle" fill="${INK}" font-size="11" font-family="sans-serif">gene ratio</text>`, w, h);
}

export function boxSvg(groups: { name: string; values: number[] }[], heading: string, ylab: string): string {
  const w = 680;
  const h = 440;
  const pad = 56;
  const all = groups.flatMap((g) => g.values);
  const min = Math.min(...all);
  const max = Math.max(...all);
  const sy = (v: number) => h - pad - ((v - min) / (max - min || 1)) * (h - pad * 2);
  const bw = (w - pad * 2) / groups.length;
  const marks = groups
    .map((g, i) => {
      const sorted = g.values.slice().sort((a, b) => a - b);
      const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))];
      const x = pad + i * bw + bw / 2;
      const y1 = sy(q(0.25));
      const y2 = sy(q(0.75));
      const top = Math.min(y1, y2);
      const height = Math.max(2, Math.abs(y2 - y1));
      return `<line x1="${x}" y1="${sy(sorted[0])}" x2="${x}" y2="${sy(sorted[sorted.length - 1])}" stroke="${AXIS}"/>
        <rect x="${x - 16}" y="${top}" width="32" height="${height}" fill="#1f6aa5" opacity="0.8"/>
        <line x1="${x - 16}" y1="${sy(q(0.5))}" x2="${x + 16}" y2="${sy(q(0.5))}" stroke="${PAPER}" stroke-width="2"/>
        <text x="${x}" y="${h - pad + 16}" text-anchor="middle" fill="${INK}" font-size="11" font-family="sans-serif">${xml(g.name)}</text>`;
    })
    .join("");
  return svgDoc(
    `${title(heading, w)}${marks}
     <text x="16" y="${h / 2}" fill="${INK}" font-size="12" font-family="sans-serif" transform="rotate(-90 16 ${h / 2})">${xml(ylab)}</text>`,
    w,
    h,
  );
}
