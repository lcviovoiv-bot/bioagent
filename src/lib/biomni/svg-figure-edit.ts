/**
 * Client-side SVG figure polish helpers (Biomni parity):
 * edit text / fill / stroke in-browser, then download SVG or PNG.
 */

import { FIGURE_CAPTION_MARK, planFigureCaption } from "@/lib/plot/figure-caption";

const SVG_NS = "http://www.w3.org/2000/svg";
/** 写图注前把原始 viewBox 高度记在这里，反复改图注才不会越写越长。 */
const CAPTION_BASE_ATTR = "data-bio-caption-base";
const CAPTION_BASE_HEIGHT_ATTR = "data-bio-caption-base-height";
const CAPTION_FILL = "#3f3f46";
const CAPTION_BG = "#ffffff";

const TEXT_TAGS = new Set(["text", "tspan"]);
const SHAPE_TAGS = new Set([
  "path",
  "rect",
  "circle",
  "ellipse",
  "polygon",
  "polyline",
  "line",
]);

export type SvgSelectionKind = "text" | "shape" | "other";

export type SvgPresentation = {
  fill: string;
  stroke: string;
  fontSize: string;
  text: string;
  editableText: boolean;
};

export function isSvgFileName(name: string): boolean {
  return /\.svg$/i.test(name.trim());
}

/** Strip .svg and append the requested download extension. */
export function exportFileName(name: string, format: "svg" | "png"): string {
  const trimmed = name.trim() || "figure.svg";
  const base = trimmed.replace(/\.svg$/i, "") || "figure";
  return `${base}.${format}`;
}

/** Guarantee a root xmlns so blob / <img> preview stays valid. */
export function ensureSvgXmlns(markup: string): string {
  const trimmed = markup.trim();
  if (!trimmed) {
    return '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
  }
  if (/<svg\b/i.test(trimmed) && !/\sxmlns\s*=/i.test(trimmed)) {
    return trimmed.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return trimmed;
}

export function selectionKindForTag(tagName: string): SvgSelectionKind {
  const tag = tagName.toLowerCase();
  if (TEXT_TAGS.has(tag)) return "text";
  if (SHAPE_TAGS.has(tag)) return "shape";
  return "other";
}

export function isEditableSvgTarget(el: Element | null | undefined): boolean {
  if (!el || el.namespaceURI !== "http://www.w3.org/2000/svg") return false;
  const kind = selectionKindForTag(el.tagName);
  return kind === "text" || kind === "shape";
}

function attrOrStyle(el: Element, name: string): string {
  const direct = el.getAttribute(name);
  if (direct && direct.trim()) return direct.trim();
  const style = (el as SVGElement).style?.getPropertyValue?.(name);
  if (style && style.trim()) return style.trim();
  return "";
}

/** Text converted to paths/shapes is not rewriteable (Biomni boundary). */
export function textIsEditable(el: Element): boolean {
  if (selectionKindForTag(el.tagName) !== "text") return false;
  // Nested tspans are fine; reject empty geometric placeholders.
  return true;
}

export function readPresentation(el: Element): SvgPresentation {
  const kind = selectionKindForTag(el.tagName);
  const editableText = kind === "text" && textIsEditable(el);
  return {
    fill: attrOrStyle(el, "fill") || (kind === "text" ? "#000000" : ""),
    stroke: attrOrStyle(el, "stroke"),
    fontSize: attrOrStyle(el, "font-size"),
    text: editableText ? (el.textContent ?? "") : "",
    editableText,
  };
}

export function applyPresentation(
  el: Element,
  patch: Partial<Pick<SvgPresentation, "fill" | "stroke" | "fontSize" | "text">>,
): void {
  if (patch.fill !== undefined) {
    el.setAttribute("fill", patch.fill);
    (el as SVGElement).style.removeProperty("fill");
  }
  if (patch.stroke !== undefined) {
    if (patch.stroke === "") {
      el.removeAttribute("stroke");
      (el as SVGElement).style.removeProperty("stroke");
    } else {
      el.setAttribute("stroke", patch.stroke);
      (el as SVGElement).style.removeProperty("stroke");
    }
  }
  if (patch.fontSize !== undefined && selectionKindForTag(el.tagName) === "text") {
    if (patch.fontSize === "") {
      el.removeAttribute("font-size");
      (el as SVGElement).style.removeProperty("font-size");
    } else {
      el.setAttribute("font-size", patch.fontSize);
      (el as SVGElement).style.removeProperty("font-size");
    }
  }
  if (patch.text !== undefined && textIsEditable(el)) {
    el.textContent = patch.text;
  }
}

export function parseSvgMarkup(markup: string): SVGSVGElement | null {
  if (typeof DOMParser === "undefined") return null;
  const doc = new DOMParser().parseFromString(ensureSvgXmlns(markup), "image/svg+xml");
  const svg = doc.querySelector("svg");
  if (!(svg instanceof SVGSVGElement)) return null;
  if (doc.querySelector("parsererror")) return null;
  return svg;
}

export function serializeSvgElement(svg: SVGSVGElement): string {
  if (typeof XMLSerializer === "undefined") return svg.outerHTML;
  return ensureSvgXmlns(new XMLSerializer().serializeToString(svg));
}

export function svgMarkupToBlob(markup: string): Blob {
  return new Blob([ensureSvgXmlns(markup)], { type: "image/svg+xml;charset=utf-8" });
}

/**
 * Rasterize SVG markup to a PNG blob via an offscreen canvas.
 * Resolves dimensions from width/height or viewBox; falls back to 800×600.
 */
export async function svgMarkupToPngBlob(markup: string, scale = 2): Promise<Blob> {
  const safe = ensureSvgXmlns(markup);
  const svg = parseSvgMarkup(safe);
  let width = 800;
  let height = 600;
  if (svg) {
    const vb = svg.viewBox?.baseVal;
    const wAttr = Number.parseFloat(svg.getAttribute("width") || "");
    const hAttr = Number.parseFloat(svg.getAttribute("height") || "");
    if (Number.isFinite(wAttr) && wAttr > 0) width = wAttr;
    else if (vb && vb.width > 0) width = vb.width;
    if (Number.isFinite(hAttr) && hAttr > 0) height = hAttr;
    else if (vb && vb.height > 0) height = vb.height;
  }

  const blob = svgMarkupToBlob(safe);
  const url = URL.createObjectURL(blob);
  try {
    const image = await loadImage(url);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas_unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = await canvasToBlob(canvas, "image/png");
    if (!png) throw new Error("png_encode_failed");
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("svg_image_load_failed"));
    image.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type);
  });
}

/** Trigger a browser download for a Blob under the given filename. */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoke on next tick so the download can start.
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Translate an element by dx/dy using a cumulative translate(...) transform. */
export function translateElement(el: Element, dx: number, dy: number): void {
  const prev = el.getAttribute("transform") || "";
  const match = /translate\(\s*([-\d.]+)[,\s]+([-\d.]+)\s*\)/.exec(prev);
  if (match) {
    const x = Number.parseFloat(match[1]) + dx;
    const y = Number.parseFloat(match[2]) + dy;
    el.setAttribute(
      "transform",
      prev.replace(match[0], `translate(${x} ${y})`),
    );
    return;
  }
  const next = `translate(${dx} ${dy})`.trim();
  el.setAttribute("transform", prev ? `${prev} ${next}` : next);
}

/* ------------------------------------------------------------------ *
 * 图注（caption）读写
 *
 * 实测问题：预览里点「编辑图注」只出来一行提示，选中不到 `<text>/<shape>`
 * 就完全没有可写控件 —— 而图注恰恰是最常要改的东西。这里把图注当作一等
 * 元素：写成一个 `<g data-bio-figure-caption>`（白底 + 折行文字），追加在
 * 图的下方，同时把 viewBox 高度撑开，导出 SVG / PNG 时自然带上。
 *
 * 反复改图注不能越写越长：原始 viewBox 高度记在 `data-bio-caption-base`，
 * 每次写入都从「原始高度 + 新图注块高度」重算。
 * ------------------------------------------------------------------ */

export type SvgViewBox = { x: number; y: number; width: number; height: number };

/** 只认纯数字（可带 px）：`width="100%"` 这种百分比不是坐标，必须忽略。 */
function numericLength(raw: string | null): number {
  if (!raw) return Number.NaN;
  const match = /^\s*([-+]?\d*\.?\d+)(?:px)?\s*$/.exec(raw);
  if (!match) return Number.NaN;
  const value = Number.parseFloat(match[1]);
  return Number.isFinite(value) && value > 0 ? value : Number.NaN;
}

/** 读 viewBox；缺失时退回 width/height 属性，再退回 640×480（与 PNG 导出一致）。 */
export function readSvgViewBox(svg: Element): SvgViewBox {
  const raw = svg.getAttribute("viewBox");
  if (raw) {
    const parts = raw.trim().split(/[\s,]+/).map((v) => Number.parseFloat(v));
    if (
      parts.length === 4 &&
      parts.every((v) => Number.isFinite(v)) &&
      parts[2] > 0 &&
      parts[3] > 0
    ) {
      return { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
    }
  }
  const w = numericLength(svg.getAttribute("width"));
  const h = numericLength(svg.getAttribute("height"));
  return {
    x: 0,
    y: 0,
    width: Number.isFinite(w) ? w : 640,
    height: Number.isFinite(h) ? h : 480,
  };
}

function captionBaseHeight(svg: Element, fallback: number): number {
  const stored = Number.parseFloat(svg.getAttribute(CAPTION_BASE_ATTR) || "");
  return Number.isFinite(stored) && stored > 0 ? stored : fallback;
}

function captionGroup(svg: Element): Element | null {
  const direct = svg.querySelector(`[${FIGURE_CAPTION_MARK}]`);
  if (direct) return direct;
  return null;
}

/** 读图注文本；`tspan` 之间用硬换行还原，保证「再写一次」得到同样的折行。 */
export function readFigureCaption(svg: Element | null | undefined): string {
  const group = svg ? captionGroup(svg) : null;
  if (!group) return "";
  const text = group.tagName.toLowerCase() === "text" ? group : group.querySelector("text");
  if (!text) return "";
  const spans = text.querySelectorAll("tspan");
  if (spans.length > 0) {
    return Array.from(spans)
      .map((span) => span.textContent ?? "")
      .join("\n")
      .trim();
  }
  return (text.textContent ?? "").trim();
}

/**
 * 写入（或清除）图注。返回是否成功 —— 拿不到 svg 就返回 false，调用方保持原样。
 * 空字符串表示「清除图注」：移除图注块并把 viewBox 复原到原始高度。
 */
export function writeFigureCaption(svg: SVGSVGElement | null | undefined, caption: string): boolean {
  if (!svg) return false;
  const doc = svg.ownerDocument;
  if (!doc) return false;

  const vb = readSvgViewBox(svg);
  const base = captionBaseHeight(svg, vb.height);
  if (!svg.hasAttribute(CAPTION_BASE_ATTR)) {
    svg.setAttribute(CAPTION_BASE_ATTR, String(base));
    const heightAttr = numericLength(svg.getAttribute("height"));
    if (Number.isFinite(heightAttr)) {
      svg.setAttribute(CAPTION_BASE_HEIGHT_ATTR, String(heightAttr));
    }
  }

  captionGroup(svg)?.remove();

  const plan = planFigureCaption(caption, { width: vb.width, height: base });
  const totalHeight = plan ? base + plan.extraHeight : base;
  svg.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.width} ${totalHeight}`);

  const baseHeightAttr = Number.parseFloat(svg.getAttribute(CAPTION_BASE_HEIGHT_ATTR) || "");
  if (Number.isFinite(baseHeightAttr) && baseHeightAttr > 0) {
    const scaled = Math.round((baseHeightAttr * totalHeight) / base);
    svg.setAttribute("height", String(scaled));
  }

  if (!plan) return true;

  const group = doc.createElementNS(SVG_NS, "g");
  group.setAttribute(FIGURE_CAPTION_MARK, "1");

  const bg = doc.createElementNS(SVG_NS, "rect");
  bg.setAttribute("x", String(vb.x));
  bg.setAttribute("y", String(base));
  bg.setAttribute("width", String(vb.width));
  bg.setAttribute("height", String(plan.extraHeight));
  bg.setAttribute("fill", CAPTION_BG);
  group.appendChild(bg);

  const text = doc.createElementNS(SVG_NS, "text");
  text.setAttribute("x", String(Math.round((vb.x + plan.pad) * 100) / 100));
  text.setAttribute("y", String(Math.round((base + plan.pad + plan.fontSize) * 100) / 100));
  text.setAttribute("font-family", "Helvetica, Arial, sans-serif");
  text.setAttribute("font-size", String(plan.fontSize));
  text.setAttribute("fill", CAPTION_FILL);
  plan.lines.forEach((line, index) => {
    const tspan = doc.createElementNS(SVG_NS, "tspan");
    tspan.setAttribute("x", String(Math.round((vb.x + plan.pad) * 100) / 100));
    if (index > 0) tspan.setAttribute("dy", String(plan.lineHeight));
    // textContent 而非 innerHTML：图注里出现 `<` 也不会被当成标签。
    tspan.textContent = line;
    text.appendChild(tspan);
  });
  group.appendChild(text);
  svg.appendChild(group);
  return true;
}
