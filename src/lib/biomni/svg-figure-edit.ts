/**
 * Client-side SVG figure polish helpers (Biomni parity):
 * edit text / fill / stroke in-browser, then download SVG or PNG.
 */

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
