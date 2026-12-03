#!/usr/bin/env node
/**
 * Dry-run printer: what each Batch-1 tool would actually launch.
 *
 * The point is that the *scheduler* builds the command, not the shell script — the
 * acceptance script must not re-derive `docker run` by hand, or it will pass while
 * the scheduler sends something else.
 *
 *   npx tsx services/hpc-scheduler/acceptance/print-run.ts          # TSV
 *   npx tsx services/hpc-scheduler/acceptance/print-run.ts --json   # full descriptors
 */

import { dockerRunArgv } from "../src/backends";
import { listContainers } from "../src/tools";
import { resultsPathFor, workDirFor } from "../../../src/lib/hpc/paths";
import type { JobSpec } from "../src/types";

const asJson = process.argv.includes("--json");
const rows = listContainers({} as NodeJS.ProcessEnv).map((container) => {
  const jobId = `smoke_${container.toolId}`;
  const spec: JobSpec = {
    jobId,
    toolId: container.toolId,
    argv: container.entrypoint,
    cpus: container.cpus,
    memMb: container.memMb,
    gpuCount: container.gpuCount,
    accelerator: container.gpuCount > 0 ? "gpu" : "cpu",
    workDir: workDirFor(jobId),
    resultsPath: resultsPathFor(jobId),
    timeSec: Math.min(container.timeSec, 600),
    env: { HPC_IMAGE: container.image },
  };
  return {
    toolId: container.toolId,
    image: container.image,
    resultsPath: spec.resultsPath,
    workDir: spec.workDir,
    requiredInputs: container.requiredInputs,
    argv: dockerRunArgv(spec, container.image, { "bioagent.tool": container.toolId, "bioagent.smoke": "1" }),
  };
});

if (asJson) {
  process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
} else {
  for (const row of rows) {
    process.stdout.write(`${row.toolId}\t${row.image}\t${row.argv.join(" ")}\n`);
  }
}
