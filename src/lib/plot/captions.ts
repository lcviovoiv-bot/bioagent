import { browserSvg } from "@/lib/plot/browser-svg";

/** Chart types that write figure files. A new kind must get a scientific title and a plot-test sample. */
export const PLOT_KINDS = ["volcano", "pca", "bar"] as const;
export type PlotKind = (typeof PLOT_KINDS)[number];

/**
 * Journal-facing titles written into figure files.
 * Product names stay in the app shell (see FIGURE_UI_CAPTIONS), never in pixels.
 */
export const SCIENTIFIC_TITLES: Record<PlotKind, string> = {
  volcano: "Volcano plot",
  bar: "Bar chart",
  pca: "Principal component analysis",
};

/**
 * Product captions for HTML around a figure (card label, figcaption).
 * Do not pass these into SVG/PNG writers or delivery image files.
 * Mirrors BioMaster: the page/report names the product; savefig output does not.
 */
export const FIGURE_UI_CAPTIONS: Record<PlotKind, string> = {
  volcano: "智生 · 火山图",
  bar: "智生 · 柱状图",
  pca: "智生 · 主成分分析",
};

/** Product marks that must not be rasterized or saved inside a figure. */
const PRODUCT_MARK = /智生|biogenius|云算/i;

/** Scientific title for a figure file. Branded or empty input falls back. */
export function figureTitle(kind: PlotKind, requested?: string): string {
  const raw = requested?.trim() ?? "";
  if (!raw || PRODUCT_MARK.test(raw)) return SCIENTIFIC_TITLES[kind];
  return raw;
}

function figureBase(fileName: string): string {
  return fileName.split(/[/\\]/).pop()?.toLowerCase() ?? "";
}

function isBarChart(base: string): boolean {
  return /(^|[^a-z])bar([^a-z]|$)/.test(base);
}

/** HTML caption for a delivered figure. Null when the file is not one of these charts. */
export function figureUiCaption(fileName: string): string | null {
  const base = figureBase(fileName);
  if (base.includes("volcano")) return FIGURE_UI_CAPTIONS.volcano;
  if (base.includes("pca")) return FIGURE_UI_CAPTIONS.pca;
  if (isBarChart(base)) return FIGURE_UI_CAPTIONS.bar;
  return null;
}

/** Accessible name for the bitmap. This is the scientific title, not the product caption. */
export function figureScientificAlt(fileName: string): string {
  const base = fileName.split(/[/\\]/).pop() ?? fileName;
  const lower = base.toLowerCase();
  if (lower.includes("volcano")) return SCIENTIFIC_TITLES.volcano;
  if (lower.includes("pca")) return SCIENTIFIC_TITLES.pca;
  if (isBarChart(lower)) return SCIENTIFIC_TITLES.bar;
  if (lower.includes("ma_plot") || lower.includes("ma-plot") || /^ma[._-]/.test(lower)) return "MA plot";
  return base;
}

/**
 * Drop product-name text nodes from an SVG before it is saved or copied into
 * `figures/`. Axis labels and scientific titles stay. The prologue is rewritten
 * so the file paints in an `<img>` thumbnail.
 */
export function publicationSvg(svg: string): string {
  const stripped = svg.replace(/<text\b[^>]*>[^<]*(?:智生|BioGenius|biogenius|云算)[^<]*<\/text>/gi, "");
  return browserSvg(stripped);
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_TEXT_CHUNKS = new Set(["tEXt", "iTXt", "zTXt"]);

/**
 * Figure bytes safe to save. SVG text nodes and PNG title/text chunks lose
 * product marks. Other files are unchanged.
 */
export function publicationFigureBytes(name: string, body: Buffer): Buffer {
  const lower = name.toLowerCase();
  if (lower.endsWith(".svg")) return Buffer.from(publicationSvg(body.toString("utf8")), "utf8");
  if (lower.endsWith(".png")) return stripPngProductText(body);
  return body;
}

function stripPngProductText(body: Buffer): Buffer {
  if (body.length < PNG_SIG.length || !body.subarray(0, PNG_SIG.length).equals(PNG_SIG)) return body;
  const kept: Buffer[] = [PNG_SIG];
  let offset = PNG_SIG.length;
  let changed = false;
  while (offset + 12 <= body.length) {
    const length = body.readUInt32BE(offset);
    const end = offset + 12 + length;
    if (end > body.length) return body;
    const type = body.subarray(offset + 4, offset + 8).toString("latin1");
    const payload = body.subarray(offset + 8, offset + 8 + length);
    const drop = PNG_TEXT_CHUNKS.has(type) && PRODUCT_MARK.test(payload.toString("utf8"));
    if (drop) changed = true;
    else kept.push(body.subarray(offset, end));
    offset = end;
    if (type === "IEND") break;
  }
  return changed ? Buffer.concat(kept) : body;
}
