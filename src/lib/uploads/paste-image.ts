/**
 * Biomni Lab paste parity: clipboard images become
 * `pasted-image-YYYY-MM-DD_HH-mm-ss-SSS.<ext>` files ready for upload.
 */

const IMAGE_MIME = /^(image\/(?:png|jpeg|jpg|gif|webp|bmp|avif))$/i;

export function isPasteImageFile(file: File): boolean {
  if (IMAGE_MIME.test(file.type)) return true;
  return /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(file.name);
}

export function pastedImageTimestamp(date = new Date()): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join("-") + "_" + [
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("-") + "-" + pad(date.getMilliseconds(), 3);
}

export function pastedImageExtension(file: File): string {
  const fromName = file.name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  if (fromName && /^(png|jpe?g|gif|webp|bmp|avif)$/.test(fromName)) {
    return fromName === "jpeg" ? "jpg" : fromName;
  }
  const mime = (file.type || "").toLowerCase();
  if (mime.includes("jpeg") || mime.includes("jpg")) return "jpg";
  if (mime.includes("gif")) return "gif";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("bmp")) return "bmp";
  if (mime.includes("avif")) return "avif";
  return "png";
}

export function pastedImageFileName(file: File, date = new Date()): string {
  return `pasted-image-${pastedImageTimestamp(date)}.${pastedImageExtension(file)}`;
}

/** Rename a clipboard/blob File to the Biomni pasted-image naming scheme. */
export function asPastedImageFile(file: File, date = new Date()): File {
  const name = pastedImageFileName(file, date);
  if (file.name === name) return file;
  return new File([file], name, {
    type: file.type || `image/${pastedImageExtension(file)}`,
    lastModified: file.lastModified || date.getTime(),
  });
}

/**
 * Collect image files from a paste event. When images are present, the caller
 * should preventDefault so the binary does not also insert as broken text.
 */
export function extractClipboardImageFiles(clipboardData: DataTransfer | null | undefined): File[] {
  if (!clipboardData) return [];
  const out: File[] = [];
  const items = clipboardData.items ? Array.from(clipboardData.items) : [];
  for (const item of items) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (file && isPasteImageFile(file)) out.push(asPastedImageFile(file));
  }
  if (out.length) return out;
  const files = clipboardData.files ? Array.from(clipboardData.files) : [];
  return files.filter(isPasteImageFile).map((file) => asPastedImageFile(file));
}

export function isImageAttachmentName(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(name);
}
