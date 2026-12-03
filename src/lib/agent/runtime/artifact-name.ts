/**
 * The single file-name rule for A1 artifacts, shared by every writer and reader.
 *
 * The accepted alphabet is deliberately narrow: ASCII alphanumerics plus CJK
 * (Han, Hiragana/Katakana, Hangul). We do NOT use `\p{L}`/`\p{N}`. Accented
 * Latin letters have two canonical encodings of the same glyph (NFC vs NFD), so
 * admitting them would let one visible filename occupy two byte sequences — the
 * exact "ambiguous encoding" that `a1-approved-content` refuses downstream, and
 * the reason `résult.csv` fails while `数据说明.txt` passes. Fullwidth forms
 * (U+FF21…) normalise back to ASCII and are refused for the same reason.
 *
 * The byte budget is UTF-8 bytes, not code points: the digest and the
 * `Content-Disposition` header both work on bytes, and one Han character costs
 * three of them.
 */

// Han, Hiragana/Katakana, Hangul, ASCII. No compatibility forms, no accents.
const BODY = String.raw`0-9A-Za-z\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af`;
const FIRST = `[${BODY}]`;
const REST = `[${BODY}._-]*`;
const NAME = new RegExp(`^${FIRST}${REST}$`);

export function artifactNameBytes(name: string): number {
  return new TextEncoder().encode(name).length;
}

export function isValidArtifactName(name: unknown, maxBytes: number): name is string {
  if (typeof name !== "string" || name.length === 0) return false;
  // Reject before the alphabet test so leading/trailing whitespace cannot be
  // "accepted" by a future alphabet that happens to include a space.
  if (name !== name.trim()) return false;
  // `FIRST` already excludes `.` and `-`/`_`, and no separator is in the
  // alphabet; these two guards keep the intent explicit if it is ever widened.
  if (name === "." || name === "..") return false;
  if (name.includes("..")) return false;
  if (!NAME.test(name)) return false;
  return artifactNameBytes(name) <= maxBytes;
}

/** Default budget for the artifact manifest the sandbox writes back. */
export const ARTIFACT_NAME_MAX_BYTES = 128;
/** Wider budget used by the approval freeze and the scientific-data adapter. */
export const ARTIFACT_NAME_MAX_BYTES_WIDE = 180;
