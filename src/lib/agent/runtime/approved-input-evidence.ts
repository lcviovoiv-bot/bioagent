import type { Prisma } from "@prisma/client";
import { hashPlanInputRecords } from "./store";
import { hashRunSpecRecords, type RunSpec } from "./run-spec";
import { selectedInputFileIds, type StagedInputsSnapshot } from "./input-staging";

/**
 * Identity-only approval evidence. Filesystem bytes are checked at execution.
 *
 * Two sources, one artifact. A legacy run freezes its params on the AnalysisPlan
 * row and is re-hashed with `hashPlanInputRecords`. A run submitted through
 * `POST /api/runs` has no plan row and carries the identical facts on its own
 * spec, re-hashed with `hashRunSpecRecords`. Both read the same projectFile rows
 * in the same transaction, so the tamper check is equally strict either way.
 */
export async function captureApprovedInputEvidence(tx: Prisma.TransactionClient, input: {
  /** Legacy: the plan row is the source of the frozen params. */
  planId?: string | null;
  /** Plan-less runs carry the same facts on the run's own spec snapshot. */
  spec?: RunSpec;
  runId: string; revision: number; ownerId: string; projectId: string; inputHash: string;
}): Promise<StagedInputsSnapshot> {
  let params: Record<string, unknown>;
  let legacyPlan: { id: string; paramsJson: string; projectId: string; pipelineId: string; cpus: number; memMb: number; timeSec: number; sampleCount: number | null } | null = null;

  if (input.spec) {
    if (input.spec.projectId !== input.projectId) throw new Error("approval_input_metadata_changed");
    params = input.spec.params;
  } else {
    if (!input.planId) throw new Error("approval_input_metadata_changed");
    const plan = await tx.analysisPlan.findFirst({ where: { id: input.planId, userId: input.ownerId, projectId: input.projectId, status: "locked" } });
    if (!plan) throw new Error("approval_input_metadata_changed");
    legacyPlan = plan;
    params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  }

  const ids = selectedInputFileIds(params);
  if (ids.length > 12 || new Set(ids).size !== ids.length) throw new Error("approval_input_metadata_changed");
  const files = ids.length ? await tx.projectFile.findMany({
    where: { id: { in: ids }, projectId: input.projectId, project: { userId: input.ownerId } },
    select: { id: true, name: true, kind: true, relPath: true, size: true, sha256: true }, orderBy: { id: "asc" },
  }) : [];
  try {
    const actual = input.spec
      ? hashRunSpecRecords(input.spec, files)
      : hashPlanInputRecords({ ...legacyPlan!, sampleCount: legacyPlan!.sampleCount ?? undefined }, files);
    if (actual !== input.inputHash) throw new Error("approval_input_metadata_changed");
  } catch {
    throw new Error("approval_input_metadata_changed");
  }
  const byId = new Map(files.map(file => [file.id, file]));
  let total = 0;
  const entries = ids.map(id => {
    const file = byId.get(id);
    if (!file || !/^[a-f0-9]{64}$/i.test(file.sha256) || file.size <= BigInt(0) || file.size > BigInt(256 * 1024 * 1024)) throw new Error("approval_input_metadata_changed");
    total += Number(file.size);
    if (total > 256 * 1024 * 1024) throw new Error("approval_input_metadata_changed");
    return { fileId: file.id, name: file.name, sha256: file.sha256.toLowerCase(), sizeBytes: Number(file.size), isolation: "contract_only" as const };
  });
  return { schema: 1, runId: input.runId, revision: input.revision, inputHash: input.inputHash,
    ownerId: input.ownerId, projectId: input.projectId, inputs: entries };
}
