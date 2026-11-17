import { prisma } from "@/lib/db";
import { digest, type HashableInputFile } from "./store";

/**
 * A run's frozen input identity, with no AnalysisPlan row behind it.
 *
 * The plan object used to be the only carrier of "what exactly is being
 * submitted". `POST /api/runs` carries the same information on the run itself:
 * the spec is resolved once, hashed, and sealed into the first
 * AgentPlanRevision — which is already the artifact the approval, execution-grant
 * and admission paths read. Nothing downstream ever needed the plan row; they
 * needed a stable, tamper-evident spec.
 */
export type RunSpec = {
  /**
   * Stable across retries of the same submission and part of the digest, so a
   * replayed idempotency key reproduces the same input hash.
   */
  specId: string;
  projectId: string;
  pipelineId: string;
  params: Record<string, unknown>;
  cpus: number;
  memMb: number;
  timeSec: number;
  sampleCount?: number;
};

export function selectedRunInputIds(params: Record<string, unknown>): string[] {
  return Array.isArray(params.inputFileIds)
    ? params.inputFileIds.filter((value): value is string => typeof value === "string")
    : [];
}

/** Hash exactly the file records read in the same approval transaction. */
export function hashRunSpecRecords(spec: RunSpec, files: readonly HashableInputFile[]): string {
  const ids = selectedRunInputIds(spec.params);
  // A missing file has to fail closed: hashing a shorter list would silently
  // approve a run against inputs the user no longer has.
  if (files.length !== ids.length) throw new Error("plan_input_binding_invalid");
  return digest({
    specId: spec.specId,
    projectId: spec.projectId,
    pipelineId: spec.pipelineId,
    params: spec.params,
    cpus: spec.cpus,
    memMb: spec.memMb,
    timeSec: spec.timeSec,
    ...(spec.sampleCount !== undefined ? { sampleCount: spec.sampleCount } : {}),
    files: files.map((file) => ({ ...file, size: file.size.toString() })),
  });
}

export async function hashRunSpec(spec: RunSpec): Promise<string> {
  const ids = selectedRunInputIds(spec.params);
  const files = ids.length
    ? await prisma.projectFile.findMany({
        where: { id: { in: ids }, projectId: spec.projectId },
        select: { id: true, name: true, kind: true, relPath: true, size: true, sha256: true },
        orderBy: { id: "asc" },
      })
    : [];
  return hashRunSpecRecords(spec, files);
}

/**
 * The spec id has to be a pure function of what the caller sent, because it is
 * an input to the digest: a retry must reproduce the identical hash, otherwise
 * every replay would look like a mutated input.
 */
export function specIdFromIdempotencyKey(idempotencyKey: string): string {
  return `rs_${digest({ idempotencyKey }).slice(0, 32)}`;
}
