/**
 * Where a scheduler job writes its files.
 *
 * INV-05 §1.6 pins the three sandbox roots and the `/mnt/results/` prefix rewrite.
 * These helpers are the only place that builds such a path, so a job id can never
 * be interpolated into a path by hand at a call site (which is how `..` gets in).
 */

import { RESULTS_ROOT } from "@/lib/hpc/results-path";

/** Job ids we mint (`hpj_<uuid>`) or accept from a backend are safe to embed. */
const SAFE_ID = /^[A-Za-z0-9._-]{1,128}$/;

function safeSegment(id: string): string {
  if (!SAFE_ID.test(id) || id === "." || id === "..") {
    throw new Error(`unsafe_path_segment:${id}`);
  }
  return id;
}

/** `/mnt/results/<jobId>/` — the job's output directory. */
export function resultsPathFor(jobId: string): string {
  return `${RESULTS_ROOT}${safeSegment(jobId)}/`;
}

/** `/mnt/results/<jobId>/<file>` for one artifact. */
export function resultFileIn(jobId: string, file: string): string {
  const parts = file
    .split("/")
    .filter((s) => s.length > 0 && s !== ".")
    .map(safeSegment);
  if (!parts.length) throw new Error("empty_result_file");
  return resultsPathFor(jobId) + parts.join("/");
}

/** Per-job scratch directory outside the sandbox roots; never served to users. */
export function workDirFor(jobId: string): string {
  return `/mnt/project-files/hpc-jobs/${safeSegment(jobId)}`;
}

/** nf-core `--outdir` for a pipeline run. */
export function pipelineResultsPathFor(pipelineId: string): string {
  return `${RESULTS_ROOT}${safeSegment(pipelineId)}/`;
}

export function pipelineWorkDirFor(pipelineId: string): string {
  return `/mnt/project-files/hpc-pipelines/${safeSegment(pipelineId)}`;
}

/**
 * Last line of defence before a path leaves the process: it must sit under the
 * results root and contain no traversal. `normalizeResultPath` already enforces
 * this, but a caller may hand a raw string straight to the response.
 */
export function assertResultsPath(path: string): string {
  if (!path.startsWith(RESULTS_ROOT) || path.split("/").includes("..")) {
    throw new Error(`not_a_results_path:${path}`);
  }
  return path;
}
