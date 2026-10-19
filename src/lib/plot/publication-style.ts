/**
 * Publication style shared by every Plot Agent figure.
 *
 * This is the TypeScript twin of `pipelines/tianhe/plots/r/theme.R` and
 * `pipelines/tianhe/plots/py/pca.py`: Okabe–Ito, DejaVu Sans, classic axes
 * (ticks, no grid), black ink, and a 450 dpi raster target. Family renderers
 * call the helpers below. `applyPublicationChrome` is also run on the way out
 * so a chart that still embeds an older hex or a generic `sans-serif` inherits
 * the same contract.
 *
 * Print size: one user unit maps to 0.2426 mm, which puts an 8-unit label at
 * 5.5 pt on the page (Nature's floor is 5 pt; the plot-pro base is 7 pt).
 * The SVG stays the vector master. `png_dpi` is the raster target for a
 * downstream export, matching the 450 dpi PNG written by `zs_save`.
 */

export const ZS_PALETTE = [
  "#999999",
  "#E69F00",
  "#56B4E9",
  "#009E73",
  "#F0E442",
  "#0072B2",
  "#D55E00",
  "#CC79A7",
  "#000000",
] as const;

/** Chromatic Okabe–Ito, grey reserved for "not significant". Same order as pca.py. */
export const ZS_SERIES = ["#E69F00", "#56B4E9", "#009E73", "#F0E442", "#0072B2", "#D55E00", "#CC79A7", "#000000"] as const;

export const ZS_UP = "#D55E00";
export const ZS_DOWN = "#0072B2";
export const ZS_NS = "#999999";
export const ZS_INK = "#000000";
export const ZS_PAPER = "#ffffff";
export const ZS_AXIS = "#000000";
export const ZS_FONT = "DejaVu Sans, Arial, Helvetica, sans-serif";
export const ZS_BASE_PT = 7;
export const ZS_PNG_DPI = 450;

/** mm per SVG user unit. 8 units → 5.5 pt. See file header. */
export const ZS_MM_PER_USER = 0.2426;

/**
 * Kinds that cannot be a true journal rendering of their nominal geometry.
 * They stay on the publication path (same font, palette, axes, provenance).
 * The note is the limit, not an opt-out.
 */
export const PUBLICATION_GEOMETRY_NOTES: Record<string, string> = {
  mol3d: "No atomic renderer. Publication chrome is applied to a 2D schematic of the supplied coordinates, not a ray-traced structure.",
  ball_stick: "No atomic renderer. Publication chrome is applied to a 2D schematic of the supplied coordinates, not a ball-and-stick model.",
  cartoon: "No secondary-structure renderer. Publication chrome is applied to a 2D schematic, not a protein cartoon.",
  surface_protein: "No molecular surface. Publication chrome is applied to a 2D schematic of the supplied coordinates.",
  electron: "No density renderer. Publication chrome is applied to a 2D schematic of the supplied coordinates.",
  ribbon: "No ribbon renderer. Publication chrome is applied to a 2D schematic, not a backbone ribbon.",
  raycast_volume: "No volume ray marcher. Publication chrome is applied to a 2D schematic of the supplied coordinates.",
  iso_surface: "No isosurface extractor. Publication chrome is applied to a 2D schematic of the supplied coordinates.",
  mesh: "No mesh viewer. Publication chrome is applied to a 2D schematic of the supplied coordinates.",
  helix_track: "Helix geometry is drawn as a 2D track with the publication chrome, not a 3D helix.",
  wordcloud: "Glyph layout rather than a statistical panel. Typography, palette and the provenance contract still apply.",
  tagcloud: "Glyph layout rather than a statistical panel. Typography, palette and the provenance contract still apply.",
};

export function publicationKindPolicy(kind: string): { styled: true; note: string | null } {
  return { styled: true, note: PUBLICATION_GEOMETRY_NOTES[kind] ?? null };
}

export function seriesColor(index: number): string {
  const n = ZS_SERIES.length;
  const i = ((index % n) + n) % n;
  return ZS_SERIES[i];
}

/** Stable colour for a group name. The same name always maps to the same swatch. */
export function groupColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) h = (Math.imul(h, 31) + name.charCodeAt(i)) >>> 0;
  return seriesColor(h);
}

export function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const raw = span / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(Math.abs(raw) || 1));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const first = Math.ceil(min / step) * step;
  const ticks: number[] = [];
  for (let t = first; t <= max + step * 1e-6 && ticks.length < 8; t += step) ticks.push(Number(t.toFixed(10)));
  return ticks;
}

export function formatTick(value: number): string {
  if (!Number.isFinite(value)) return "";
  if (Math.abs(value) >= 100 || Number.isInteger(value)) return value.toFixed(0);
  return value.toPrecision(2);
}

function xml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Left-aligned title, matching theme_zs (hjust = 0). */
export function pubTitle(text: string, x = 8, y = 18): string {
  return `<text x="${x}" y="${y}" text-anchor="start" fill="${ZS_INK}" font-size="12" font-family="${ZS_FONT}">${xml(text)}</text>`;
}

export type AxisTick = { at: number; label: string };

/**
 * Classic axes: baseline, outward ticks, no grid. Pass `xTicks` / `yTicks`
 * in SVG coordinates when the scale is known; otherwise ticks are evenly spaced.
 */
export function classicAxes(spec: {
  left: number;
  top: number;
  right: number;
  bottom: number;
  xlab?: string;
  ylab?: string;
  xTicks?: AxisTick[];
  yTicks?: AxisTick[];
}): string {
  const { left, top, right, bottom } = spec;
  const tick = 4;
  const xTicks = spec.xTicks?.length
    ? spec.xTicks
    : [0, 1, 2, 3, 4].map((i) => ({ at: left + ((right - left) * i) / 4, label: "" }));
  const yTicks = spec.yTicks?.length
    ? spec.yTicks
    : [0, 1, 2, 3, 4].map((i) => ({ at: bottom - ((bottom - top) * i) / 4, label: "" }));
  const xMarks = xTicks
    .map((t) => {
      const label = t.label
        ? `<text x="${t.at.toFixed(1)}" y="${bottom + 16}" text-anchor="middle" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">${xml(t.label)}</text>`
        : "";
      return `<line x1="${t.at.toFixed(1)}" y1="${bottom}" x2="${t.at.toFixed(1)}" y2="${bottom + tick}" stroke="${ZS_AXIS}" stroke-width="0.8"/>${label}`;
    })
    .join("");
  const yMarks = yTicks
    .map((t) => {
      const label = t.label
        ? `<text x="${(left - 6).toFixed(1)}" y="${(t.at + 3).toFixed(1)}" text-anchor="end" fill="${ZS_INK}" font-size="10" font-family="${ZS_FONT}">${xml(t.label)}</text>`
        : "";
      return `<line x1="${left - tick}" y1="${t.at.toFixed(1)}" x2="${left}" y2="${t.at.toFixed(1)}" stroke="${ZS_AXIS}" stroke-width="0.8"/>${label}`;
    })
    .join("");
  const xlab = spec.xlab
    ? `<text x="${((left + right) / 2).toFixed(1)}" y="${bottom + (spec.xTicks?.some((t) => t.label) ? 30 : 18)}" text-anchor="middle" fill="${ZS_INK}" font-size="11" font-family="${ZS_FONT}">${xml(spec.xlab)}</text>`
    : "";
  const midY = (top + bottom) / 2;
  const ylabX = Math.max(14, left - (spec.yTicks?.some((t) => t.label) ? 36 : 28));
  const ylab = spec.ylab
    ? `<text x="${ylabX}" y="${midY.toFixed(1)}" text-anchor="middle" fill="${ZS_INK}" font-size="11" font-family="${ZS_FONT}" transform="rotate(-90 ${ylabX} ${midY.toFixed(1)})">${xml(spec.ylab)}</text>`
    : "";
  return `<line x1="${left}" y1="${bottom}" x2="${right}" y2="${bottom}" stroke="${ZS_AXIS}" stroke-width="0.8"/>
  <line x1="${left}" y1="${top}" x2="${left}" y2="${bottom}" stroke="${ZS_AXIS}" stroke-width="0.8"/>
  ${xMarks}${yMarks}${xlab}${ylab}`;
}

/** Blue–white–vermillion diverging colour, colour-blind safer than red/green. */
export function divergeColor(t: number, limit = 2.5): string {
  const x = Math.max(-1, Math.min(1, t / (limit || 1)));
  const hex = x >= 0 ? ZS_UP : ZS_DOWN;
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  const u = Math.abs(x);
  const mix = (c: number) => Math.round(255 + (c - 255) * u);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

const LEGACY_TO_OKABE: Record<string, string> = {
  "#1f6aa5": "#0072B2",
  "#2471a3": "#56B4E9",
  "#2563eb": "#0072B2",
  "#1a5276": "#0072B2",
  "#c0392b": "#D55E00",
  "#dc2626": "#D55E00",
  "#1e8449": "#009E73",
  "#16a085": "#009E73",
  "#17a589": "#009E73",
  "#b9770e": "#E69F00",
  "#6c3483": "#CC79A7",
  "#7d3c98": "#CC79A7",
  "#884ea0": "#CC79A7",
  "#34495e": "#000000",
  "#94a3b8": "#999999",
  "#cbd5e1": "#999999",
  "#64748b": "#999999",
  "#0f172a": "#000000",
  "#334155": "#000000",
};

function rewriteLegacyColors(svg: string): string {
  return svg.replace(/#([0-9a-fA-F]{6})\b/g, (hex) => LEGACY_TO_OKABE[hex.toLowerCase()] ?? hex);
}

function rewriteFontFamilies(svg: string): string {
  return svg
    .replace(/font-family="[^"]*"/g, `font-family="${ZS_FONT}"`)
    .replace(/font-family:\s*(?:'[^']*'|"[^"]*"|[^;'"]+)/g, `font-family: '${ZS_FONT}'`);
}

function attrNumber(svg: string, name: string): number | null {
  const hit = new RegExp(`${name}="([0-9.]+)"`).exec(svg);
  if (!hit) return null;
  const value = Number(hit[1]);
  return Number.isFinite(value) ? value : null;
}

function mmFromCssLength(raw: string): number | null {
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n)) return null;
  if (raw.endsWith("mm")) return round1(n);
  if (raw.endsWith("cm")) return round1(n * 10);
  if (raw.endsWith("in")) return round1(n * 25.4);
  if (raw.endsWith("pt")) return round1((n * 25.4) / 72);
  if (raw.endsWith("px")) return round1((n * 25.4) / 96);
  return null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function stampRoot(svg: string): string {
  return svg.replace(/<svg\b([^>]*)>/, (full, attrs: string) => {
    if (attrs.includes("data-zs-style=")) return full;
    const view = /viewBox="0 0 ([0-9.]+) ([0-9.]+)"/.exec(attrs);
    const widthRaw = /(?:^|\s)width="([^"]+)"/.exec(attrs)?.[1] ?? "";
    const heightRaw = /(?:^|\s)height="([^"]+)"/.exec(attrs)?.[1] ?? "";
    let widthMm: number | null = mmFromCssLength(widthRaw);
    let heightMm: number | null = mmFromCssLength(heightRaw);
    if (widthMm == null && view && /^[0-9.]+$/.test(widthRaw)) {
      widthMm = round1(Number(view[1]) * ZS_MM_PER_USER);
      heightMm = round1(Number(view[2]) * ZS_MM_PER_USER);
    }
    let extra = ` data-zs-style="publication" data-zs-palette="okabe-ito" data-zs-base-pt="${ZS_BASE_PT}" data-zs-png-dpi="${ZS_PNG_DPI}"`;
    if (widthMm != null) extra += ` data-zs-width-mm="${widthMm}"`;
    if (heightMm != null) extra += ` data-zs-height-mm="${heightMm}"`;
    if (!/font-family=/.test(attrs)) extra += ` font-family="${ZS_FONT}"`;
    return `<svg${attrs}${extra}>`;
  });
}

/**
 * Normalize one SVG onto the publication contract. Idempotent: a second pass
 * does not duplicate attributes or shift colours that are already Okabe–Ito.
 */
export function applyPublicationChrome(svg: string): string {
  const colored = rewriteLegacyColors(svg).replace(/\srx="4"/g, "").replace(/\srx='4'/g, "");
  return stampRoot(rewriteFontFamilies(colored));
}

export function publicationRecord(kind: string, svg: string): Record<string, unknown> {
  const note = PUBLICATION_GEOMETRY_NOTES[kind] ?? null;
  return {
    figure: kind,
    kind,
    engine: "svg",
    style: "publication",
    palette: "okabe-ito",
    font_family: ZS_FONT,
    base_pt: ZS_BASE_PT,
    png_dpi: ZS_PNG_DPI,
    width_mm: attrNumber(svg, "data-zs-width-mm"),
    height_mm: attrNumber(svg, "data-zs-height-mm"),
    master: "svg",
    ...(note ? { geometry_note: note } : {}),
  };
}

export function publicationProvenanceJson(kind: string, svg: string): string {
  return `${JSON.stringify(publicationRecord(kind, svg), null, 2)}\n`;
}
