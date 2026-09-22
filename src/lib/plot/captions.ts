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
 * Mirrors BioMaster: the page/report names the product; savefig output does not.
 */
export const FIGURE_UI_CAPTIONS: Record<PlotKind, string> = {
  volcano: "智生 · 火山图",
  bar: "智生 · 柱状图",
  pca: "智生 · 样本均值",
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
 * `figures/`. Axis labels and scientific titles stay.
 */
export function publicationSvg(svg: string): string {
  return svg.replace(/<text\b[^>]*>[^<]*(?:智生|BioGenius|biogenius|云算)[^<]*<\/text>/gi, "");
}
