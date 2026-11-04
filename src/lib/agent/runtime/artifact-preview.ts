/**
 * T16 — authorized inline preview policy for run artifacts.
 *
 * The single-artifact route has always forced `Content-Disposition: attachment`.
 * A preview is a browser-renderable surface, so `inline` is granted only for a
 * fixed allowlist of inert media types under a byte cap; every other artifact
 * keeps the download disposition. `image/svg+xml`, `text/html`, `*+xml` and
 * `application/octet-stream` are deliberately absent: the first three can run
 * script in this origin, the last one has no meaningful preview.
 */

/** Media types that may be rendered inline. Inert by construction: no script. */
const INLINE_PREVIEW_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "application/pdf",
  "text/plain",
  "text/csv",
  "text/tab-separated-values",
  "text/markdown",
  "application/json",
]);

/** Inline preview is capped so a huge artifact is always delivered as a download. */
export const INLINE_PREVIEW_MAX_BYTES = 4 * 1024 * 1024;

export type PreviewReason = "not-requested" | "media-type" | "too-large";

export type PreviewDecision =
  | { inline: true; mediaType: string }
  | { inline: false; reason: PreviewReason };

/**
 * Decide whether verified artifact bytes may be served inline.
 *
 * `sizeBytes` must be the *real* byte length that was just read and hashed, not
 * the DB row value: a row that under-reports its size must not widen the cap.
 */
export function decideArtifactPreview(input: {
  requested: boolean;
  mediaType: string;
  sizeBytes: number;
}): PreviewDecision {
  if (!input.requested) return { inline: false, reason: "not-requested" };
  const mediaType = input.mediaType.trim().toLowerCase().split(";")[0].trim();
  if (!INLINE_PREVIEW_TYPES.has(mediaType)) return { inline: false, reason: "media-type" };
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 0 || input.sizeBytes > INLINE_PREVIEW_MAX_BYTES) {
    return { inline: false, reason: "too-large" };
  }
  return { inline: true, mediaType };
}

/**
 * Content-Security-Policy for text-like previews. PDF is exempt because a
 * `sandbox` directive can leave the browser's PDF viewer blank; the response is
 * still `nosniff` and never `text/html`/`image/svg+xml`.
 */
export function previewContentSecurityPolicy(mediaType: string): string | undefined {
  return mediaType === "application/pdf" ? undefined : "default-src 'none'; sandbox";
}
