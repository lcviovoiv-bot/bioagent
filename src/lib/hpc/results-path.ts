/**
 * Result-path normalisation.
 *
 * Evidence: INV-05 §1.6 — the sandbox path constants are `/mnt/results/`,
 * `/mnt/user-uploads/` and `/mnt/project-files/` (`chunks__3191` module 85518),
 * and message-body links are normalised with
 * `/^(?:sandbox:|file:\/\/)?\/mnt\/results\//` → rewritten to `/mnt/results/...`
 * before becoming a clickable file button.
 *
 * Consequence for our API (§1.6, §4.5): a job's outputs are **string paths**, not
 * a structured `outputs[]`. Structured retrieval exists only for pipelines
 * (`lineage/output?path=`, `lineage/outputs?process=`, `reports`). So this module
 * is the single place that decides whether a string from a tool log is a result
 * path, and it must refuse anything that escapes the sandbox roots.
 */

export const RESULTS_ROOT = "/mnt/results/";
export const UPLOADS_ROOT = "/mnt/user-uploads/";
export const PROJECT_FILES_ROOT = "/mnt/project-files/";

export const SANDBOX_ROOTS = [RESULTS_ROOT, UPLOADS_ROOT, PROJECT_FILES_ROOT] as const;

/** Upstream's own prefix regex, generalised over the three roots. */
const PREFIX_RE = /^(?:sandbox:|file:\/\/+)?(\/mnt\/(?:results|user-uploads|project-files))\/+/i;

function splitSegments(path: string): string[] {
  return path.split("/").filter((s) => s.length > 0 && s !== ".");
}

/**
 * Normalise a path into one of the sandbox roots, or return null.
 *
 * Accepted inputs (all collapse to the same output):
 *   `/mnt/results/x/y.pdb`
 *   `sandbox:/mnt/results/x/y.pdb`
 *   `file:///mnt/results/x/y.pdb`
 *   `/mnt/results//x//y.pdb`
 *   `results/x/y.pdb`, `./results/x/y.pdb`      → relative form a tool logs
 *   `x/y.pdb`                                   → bare relative output name
 *
 * Rejected (null): empty strings, `..` traversal, absolute paths outside the
 * sandbox roots, `http(s)://` URLs (those are fetched, not reclaimed), and any
 * path containing a NUL byte. A refusal is deliberate: a wrong normalisation
 * would point the download endpoint at the host filesystem.
 */
export function normalizeResultPath(raw: unknown, root: string = RESULTS_ROOT): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/^["'`]|["'`]$/g, "");
  if (!trimmed || trimmed.includes("\0")) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !/^file:\/\//i.test(trimmed)) return null;

  // `file:///mnt/...`, `file://mnt/...` and `file:/mnt/...` are the same link with a
  // different number of slashes. Collapsing the scheme first means the rest of this
  // function only ever sees a plain absolute or relative path; leaving it to the
  // prefix regex produced `/mnt/results/file:/mnt/results/...` for the two-slash form.
  const withoutScheme = /^file:\/+/i.test(trimmed) ? trimmed.replace(/^file:\/+/i, "/") : trimmed;

  const base = SANDBOX_ROOTS.includes(root as (typeof SANDBOX_ROOTS)[number]) ? root : RESULTS_ROOT;
  const baseName = base.slice("/mnt/".length); // "results/" etc.

  const prefixed = PREFIX_RE.exec(withoutScheme);
  let rest: string;
  if (prefixed) {
    // Keep the root the caller wrote: a link to /mnt/user-uploads/ stays there.
    const rootPath = canonicalRoot(prefixed[1] + "/");
    rest = withoutScheme.slice(prefixed[0].length);
    return finish(rootPath, rest);
  }

  const stripped = withoutScheme.replace(/^\.\//, "");
  if (stripped.startsWith(baseName)) return finish(base, stripped.slice(baseName.length));
  if (stripped === baseName.replace(/\/$/, "")) return finish(base, "");
  if (stripped.startsWith("results/")) return finish(RESULTS_ROOT, stripped.slice("results/".length));
  if (stripped.startsWith("/")) {
    // Absolute but outside every sandbox root: refuse rather than remap.
    return null;
  }
  return finish(base, stripped);
}

function canonicalRoot(path: string): string {
  const t = path.replace(/\/+$/, "");
  if (t === "/mnt/user-uploads") return UPLOADS_ROOT;
  if (t === "/mnt/project-files") return PROJECT_FILES_ROOT;
  return RESULTS_ROOT;
}

function finish(root: string, rest: string): string | null {
  const segments = splitSegments(rest);
  if (segments.some((s) => s === "..")) return null;
  return root + segments.join("/");
}

export function isResultPath(raw: unknown): boolean {
  const p = normalizeResultPath(raw);
  return typeof p === "string" && p.startsWith(RESULTS_ROOT);
}

/** Path relative to `/mnt/results/`; null when the input is not a results path. */
export function resultRelativePath(raw: unknown): string | null {
  const p = normalizeResultPath(raw);
  if (!p || !p.startsWith(RESULTS_ROOT)) return null;
  const rel = p.slice(RESULTS_ROOT.length);
  return rel.length ? rel : null;
}

export function resultFileName(raw: unknown): string | null {
  const rel = resultRelativePath(raw);
  if (!rel) return null;
  const parts = rel.split("/");
  return parts[parts.length - 1] || null;
}

/**
 * Harvest result paths from a free-text log tail.
 *
 * Tool logs mention outputs as `wrote /mnt/results/...`, `sandbox:/mnt/results/...`
 * or `[done] results/x.pdb`. Only tokens that normalise to a *results* path are
 * returned, in first-seen order, de-duplicated, capped so a 200-line tail cannot
 * produce an unbounded list.
 */
export function harvestResultPaths(text: unknown, limit = 200): string[] {
  if (typeof text !== "string" || !text) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /(?:sandbox:|file:\/\/+)?\/mnt\/results\/[^\s"'`,;:)\]}<>]+/gi;
  for (const match of text.matchAll(re)) {
    const normalized = normalizeResultPath(match[0]);
    if (!normalized || !normalized.startsWith(RESULTS_ROOT) || normalized === RESULTS_ROOT) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (out.length >= limit) break;
  }
  return out;
}

/** `tail` guard shared by the log endpoints: upstream defaults to 200 lines. */
export function parseTailParam(raw: string | null, fallback = 200, max = 5000): number {
  const n = Number((raw || "").trim());
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), max);
}

export function tailLines(text: string, tail: number): string {
  if (!text) return "";
  const lines = text.split(/\r?\n/);
  // A trailing newline produces one empty element; do not count it as a line.
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines.slice(Math.max(0, lines.length - tail)).join("\n");
}
