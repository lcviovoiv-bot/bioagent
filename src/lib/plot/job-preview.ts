export type JobPreviewFile = {
  id: string;
  name: string;
  kind: string;
  relPath?: string;
};

function baseName(path: string): string {
  return path.split(/[/\\]/).pop()?.toLowerCase() ?? "";
}

/** One card per chart. `volcano.png` and `figures/volcano.svg` are the same chart. */
function figureStem(file: JobPreviewFile): string {
  const base = baseName(file.relPath || file.name);
  return base.replace(/\.preview\.png$/i, "").replace(/\.(png|svg|jpe?g|webp|gif)$/i, "");
}

/**
 * Lower is a better jobs-page thumbnail.
 * PNG paints in `<img>`. The matplotlib SVG embeds a raster and a prologue
 * that browsers reject, so it is only the fallback when no bitmap exists.
 */
function previewRank(file: JobPreviewFile): number {
  const base = baseName(file.relPath || file.name);
  if (base.endsWith(".preview.png")) return 0;
  if (base.endsWith(".png")) return 1;
  if (/\.(jpe?g|webp)$/i.test(base)) return 2;
  if (base.endsWith(".gif")) return 3;
  if (base.endsWith(".svg")) return 4;
  return 9;
}

function prefer(candidate: JobPreviewFile, current: JobPreviewFile): boolean {
  const rankDelta = previewRank(candidate) - previewRank(current);
  if (rankDelta !== 0) return rankDelta < 0;
  const candidateFigures = (candidate.relPath || "").replace(/\\/g, "/").includes("/figures/");
  const currentFigures = (current.relPath || "").replace(/\\/g, "/").includes("/figures/");
  return candidateFigures && !currentFigures;
}

/**
 * Figures to show on a job card. One file per chart, PNG before SVG, and the
 * `figures/` copy before the duplicate written at `out/`.
 */
export function jobFigurePreviews<T extends JobPreviewFile>(jobId: string, files: T[]): T[] {
  const mine = files.filter((file) => {
    if (file.kind !== "plot" || !file.relPath) return false;
    return file.relPath.split(/[/\\]/).includes(jobId);
  });
  const best = new Map<string, T>();
  for (const file of mine) {
    const stem = figureStem(file);
    if (!stem) continue;
    const current = best.get(stem);
    if (!current || prefer(file, current)) best.set(stem, file);
  }
  return [...best.values()];
}
