/**
 * Metering — the "配额计量" leg of the five things INV-05 §4.7 says to build.
 *
 * Scope discipline: this measures consumption (GPU-seconds, CPU-seconds, peak
 * memory, admitted machine-slots). It does **not** price anything. Pricing a
 * GPU-second is a business decision that no evidence in INV-05 supports, and the
 * honest default is therefore rate 0 with an explicit env override — a silently
 * invented rate would be the kind of number that later shows up in an invoice.
 */

import type { JobSpec } from "./types";

export type MeterSample = {
  jobId: string;
  toolId: string;
  /** Wall-clock seconds the backend reported. */
  wallSec: number;
  gpuCount: number;
  cpus: number;
  memMb: number;
};

export type MeterTotals = {
  jobs: number;
  wallSec: number;
  gpuSec: number;
  cpuSec: number;
  /** Peak concurrent GPU devices observed. */
  peakGpu: number;
  /** Only non-zero when `HPC_GPU_FEN_PER_HOUR` is configured. */
  costFen: number;
  rateConfigured: boolean;
};

export function meterTotals(samples: MeterSample[], env: NodeJS.ProcessEnv = process.env): MeterTotals {
  const rate = Number((env.HPC_GPU_FEN_PER_HOUR || "").trim());
  const rateConfigured = Number.isFinite(rate) && rate > 0;
  let wallSec = 0;
  let gpuSec = 0;
  let cpuSec = 0;
  let peakGpu = 0;
  for (const sample of samples) {
    wallSec += sample.wallSec;
    gpuSec += sample.wallSec * sample.gpuCount;
    cpuSec += sample.wallSec * sample.cpus;
    peakGpu = Math.max(peakGpu, sample.gpuCount);
  }
  return {
    jobs: samples.length,
    wallSec: round(wallSec),
    gpuSec: round(gpuSec),
    cpuSec: round(cpuSec),
    peakGpu,
    // GPU-hours × fen/hour. Rounded once, at the end.
    costFen: rateConfigured ? Math.round((gpuSec / 3600) * rate) : 0,
    rateConfigured,
  };
}

export function sampleFor(spec: JobSpec, wallSec: number): MeterSample {
  return {
    jobId: spec.jobId,
    toolId: spec.toolId,
    wallSec: Math.max(0, Math.round(wallSec)),
    gpuCount: spec.gpuCount,
    cpus: spec.cpus,
    memMb: spec.memMb,
  };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
