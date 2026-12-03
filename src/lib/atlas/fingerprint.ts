/**
 * Fingerprint + SQL normalization for captured Atlas app snapshots.
 *
 * These two functions are the whole contract between a recorded snapshot and the
 * query that may be served from it: the file's own bytes are fingerprinted into
 * its file name, and the index pins that fingerprint so a mismatched (or edited)
 * recording can never be served as if it were the answer.
 *
 * Kept in `src/lib` rather than next to the browser bridge because
 * `scripts/atlas-add-target.ts` must compute exactly the same values when it
 * appends a target — two implementations would drift and silently break lookup.
 */

/** FNV-1a over UTF-16 code units, 8 lowercase hex digits. */
export function fnv1a32(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Collapse whitespace runs, trim, lowercase.
 *
 * Deliberately does not rewrite `a=1` into `a = 1`: the bridge refuses shape
 * guessing, because the previous `sql.includes(...)` heuristic served whichever
 * snapshot contained the symbol and produced fabricated answers.
 */
export function normalizeAppSql(sql: string): string {
  return sql.replace(/\s+/g, " ").trim().toLowerCase();
}
