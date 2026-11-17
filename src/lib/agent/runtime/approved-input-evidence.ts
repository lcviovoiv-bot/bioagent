import type { Prisma } from "@prisma/client";
import { hashRunSpecRecords, type RunSpec } from "./run-spec";
import { selectedInputFileIds, type StagedInputsSnapshot } from "./input-staging";

/**
 * Identity-only approval evidence. Filesystem bytes are checked at execution.
 *
 * The run's own spec snapshot is the only source of the frozen params: it is
 * re-hashed against the projectFile rows read in the same transaction, so a
 * plan row is neither needed nor consulted.
 */
export async function captureApprovedInputEvidence(tx: Prisma.TransactionClient, input: {
  /** The facts the caller reviewed, frozen on the run's revision 1. */
  spec: RunSpec;
  runId: string; revision: number; ownerId: string; projectId: string; inputHash: string;
}): Promise<StagedInputsSnapshot> {
  if (input.spec.projectId !== input.projectId) throw new Error("approval_input_metadata_changed");
  const params = input.spec.params;

  const ids = selectedInputFileIds(params);
  if (ids.length > 12 || new Set(ids).size !== ids.length) throw new Error("approval_input_metadata_changed");
  const files = ids.length ? await tx.projectFile.findMany({
    where: { id: { in: ids }, projectId: input.projectId, project: { userId: input.ownerId } },
    select: { id: true, name: true, kind: true, relPath: true, size: true, sha256: true }, orderBy: { id: "asc" },
  }) : [];
  try {
    const actual = hashRunSpecRecords(input.spec, files);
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
