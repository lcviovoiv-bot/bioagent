import { xml } from "@/lib/pipelines/real/tables";
import type { KmPoint } from "@/lib/pipelines/real/stats";
import { publicationSvg } from "@/lib/plot/captions";
import {
  ZS_AXIS,
  ZS_FONT,
  ZS_INK,
  ZS_PAPER,
  classicAxes,
  divergeColor,
  formatTick,
  niceTicks,
  pubTitle,
  seriesColor,
} from "@/lib/plot/publication-style";

const PAPER = ZS_PAPER;
const INK = ZS_INK;

export function svgDoc(inner: string, w = 720, h = 460): string {
  return publicationSvg(`<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="100%" height="100%" fill="${PAPER}"/>
  ${inner}
</svg>`);
}

function title(text: string, _w: number): string {
  return pubTitle(text);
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
          return `<rect x="${(left + j * cw).toFixed(1)}" y="${(top + i * rh).toFixed(1)}" width="${cw - 1}" height="${rh - 1}" fill="${divergeColor(v)}"/>`;
        })
        .join(""),
    )
    .join("");
  const rl = rowLabels
    .map((lab, i) => `<text x="${left - 4}" y="${top + i * rh + rh * 0.8}" text-anchor="end" fill="${INK}" font-size="8" font-family="${ZS_FONT}">${xml(lab.slice(0, 14))}</text>`)
    .join("");
  const cl = colLabels
    .map(
      (lab, j) =>
        `<text x="${left + j * cw + 2}" y="${top + rowLabels.length * rh + 12}" fill="${INK}" font-size="8" font-family="${ZS_FONT}" transform="rotate(50 ${left + j * cw + 2} ${top + rowLabels.length * rh + 12})">${xml(lab.slice(0, 10))}</text>`,
    )
    .join("");
  const legendX = left + colLabels.length * cw + 16;
  const legendH = Math.min(80, h - top - 36);
  const steps = 12;
  const ramp = Array.from({ length: steps }, (_, i) => {
    const t = 2.5 - (5 * i) / (steps - 1);
    const y = top + (legendH * i) / steps;
    return `<rect x="${legendX}" y="${y.toFixed(1)}" width="10" height="${(legendH / steps + 0.4).toFixed(1)}" fill="${divergeColor(t)}"/>`;
  }).join("");
  const legend = `${ramp}<text x="${legendX + 14}" y="${top + 8}" fill="${INK}" font-size="8" font-family="${ZS_FONT}">2.5</text><text x="${legendX + 14}" y="${top + legendH}" fill="${INK}" font-size="8" font-family="${ZS_FONT}">−2.5</text><text x="${legendX}" y="${top + legendH + 14}" fill="${INK}" font-size="8" font-family="${ZS_FONT}">z</text>`;
  return svgDoc(`${title(heading, w)}${cells}${rl}${cl}${legend}`, Math.max(w, legendX + 48), h + 40);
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
     ${classicAxes({ left: pad, top: pad, right: w - pad, bottom: h - pad, xlab, ylab })}
     ${dots}`,
    w,
    h,
  );
}

export function kmSvg(series: { name: string; color: string; curve: KmPoint[] }[], heading: string): string {
  const w = 680;
  const h = 460;
  const pad = 56;
  const plotTop = pad + 8 + series.length * 14;
  const plotRight = w - pad - 120;
  const maxT = Math.max(1, ...series.flatMap((s) => s.curve.map((p) => p.time)));
  const sx = (t: number) => pad + (t / maxT) * (plotRight - pad);
  const sy = (s: number) => h - pad - s * (h - pad - plotTop);
  const paths = series
    .map((s) => {
      const d = s.curve.map((p, i) => `${i === 0 ? "M" : "L"}${sx(p.time).toFixed(1)},${sy(p.survival).toFixed(1)}`).join(" ");
      return `<path d="${d}" fill="none" stroke="${s.color}" stroke-width="2"/>`;
    })
    .join("");
  const legend = series
    .map(
      (s, i) =>
        `<rect x="${w - pad - 110}" y="${pad + i * 14}" width="8" height="8" fill="${s.color}"/><text x="${w - pad - 98}" y="${pad + 8 + i * 14}" fill="${INK}" font-size="10" font-family="${ZS_FONT}">${xml(s.name)}</text>`,
    )
    .join("");
  return svgDoc(
    `${title(heading, w)}${legend}
     ${classicAxes({ left: pad, top: plotTop, right: plotRight, bottom: h - pad, xlab: "time", ylab: "survival probability" })}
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
      const color = divergeColor(r.negLog / maxN, 1);
      return `<text x="${left - 8}" y="${y + 4}" text-anchor="end" fill="${INK}" font-size="11" font-family="${ZS_FONT}">${xml(r.label.slice(0, 36))}</text>
        <circle cx="${x.toFixed(1)}" cy="${y}" r="${radius.toFixed(1)}" fill="${color}" opacity="0.9"/>`;
    })
    .join("");
  return svgDoc(`${title(heading, w)}${marks}<text x="${(left + w) / 2}" y="${h - 12}" text-anchor="middle" fill="${INK}" font-size="11" font-family="${ZS_FONT}">gene ratio</text>`, w, h);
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
  const yTicks = niceTicks(min, max, 4).map((t) => ({ at: sy(t), label: formatTick(t) }));
  const marks = groups
    .map((g, i) => {
      const sorted = g.values.slice().sort((a, b) => a - b);
      const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))];
      const x = pad + i * bw + bw / 2;
      const y1 = sy(q(0.25));
      const y2 = sy(q(0.75));
      const top = Math.min(y1, y2);
      const height = Math.max(2, Math.abs(y2 - y1));
      const color = seriesColor(i);
      const points = g.values
        .map((v, j) => {
          const unit = (Math.sin(j * 12.9898 + i * 78.233) + 1) / 2;
          const jitter = unit * 16 - 8;
          return `<circle cx="${(x + jitter).toFixed(1)}" cy="${sy(v).toFixed(1)}" r="2.2" fill="${color}" opacity="0.85"/>`;
        })
        .join("");
      return `<line x1="${x}" y1="${sy(sorted[0])}" x2="${x}" y2="${sy(sorted[sorted.length - 1])}" stroke="${ZS_AXIS}"/>
        <rect x="${x - 16}" y="${top}" width="32" height="${height}" fill="${PAPER}" stroke="${color}" stroke-width="1.2"/>
        <line x1="${x - 16}" y1="${sy(q(0.5))}" x2="${x + 16}" y2="${sy(q(0.5))}" stroke="${ZS_INK}" stroke-width="1.4"/>
        ${points}
        <text x="${x}" y="${h - pad + 32}" text-anchor="middle" fill="${INK}" font-size="11" font-family="${ZS_FONT}">${xml(g.name)}</text>`;
    })
    .join("");
  return svgDoc(
    `${title(heading, w)}${classicAxes({ left: pad, top: pad, right: w - pad, bottom: h - pad, ylab, yTicks })}${marks}`,
    w,
    h,
  );
}
