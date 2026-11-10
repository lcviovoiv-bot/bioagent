import { extname } from "node:path";

/** Files bigger than this are left in the sandbox instead of copied into a blob. */
export const MAX_ARTIFACT_BYTES = 25 * 1024 * 1024;
export const ARTIFACT_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif", ".pdf",
  ".csv", ".tsv", ".json", ".md", ".txt", ".html", ".xlsx", ".zip",
]);

export type KernelArtifactSnapshot = Map<string, { size: number; mtimeMs: number }>;

export function isKernelTurnArtifact(
  entry: { path: string; size: number; mtimeMs: number },
  before?: KernelArtifactSnapshot | null,
): boolean {
  const ext = extname(entry.path).toLowerCase();
  if (!ARTIFACT_EXTENSIONS.has(ext)) return false;
  if (entry.size <= 0 || entry.size > MAX_ARTIFACT_BYTES) return false;
  // Sandbox scratch: hidden temp files and pip/ipython caches are not results.
  if (entry.path.split("/").some((segment) => segment.startsWith(".") || segment === "__pycache__")) return false;
  const prior = (before ?? new Map()).get(entry.path);
  if (!prior) return true;
  // Touched (rewritten) during the turn, e.g. the same plot name regenerated.
  return prior.size !== entry.size || entry.mtimeMs > prior.mtimeMs;
}
