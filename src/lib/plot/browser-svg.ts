/**
 * Matplotlib writes an SVG 1.1 prologue (`<?xml …?>` plus an external DOCTYPE).
 * The plot script also used to prepend a count comment in front of that
 * declaration. Chrome refuses to paint that document in an `<img>`, which is
 * the jobs-page thumbnail. A browser image needs the `<svg>` root first
 * (a count comment may sit in front of it). External doctypes are dropped.
 */
export function browserSvg(svg: string): string {
  const start = svg.search(/<svg\b/i);
  if (start < 0) return svg;
  const comments = svg.slice(0, start).match(/<!--[\s\S]*?-->/g) ?? [];
  const root = svg.slice(start);
  return comments.length ? `${comments.join("\n")}\n${root}` : root;
}

/** MIME for a figure blob URL. A missing or generic type makes SVG `<img>` fail. */
export function imageBlobType(fileName: string, contentType: string | null): string {
  const header = contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
  if (header.startsWith("image/")) return header;
  const base = fileName.split(/[/\\]/).pop()?.toLowerCase() ?? "";
  if (base.endsWith(".svg")) return "image/svg+xml";
  if (base.endsWith(".png")) return "image/png";
  if (base.endsWith(".jpg") || base.endsWith(".jpeg")) return "image/jpeg";
  if (base.endsWith(".webp")) return "image/webp";
  if (base.endsWith(".gif")) return "image/gif";
  return header || "application/octet-stream";
}
