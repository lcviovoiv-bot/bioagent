import type { Prisma } from "@prisma/client";
import { hashPlanInputRecords } from "./store";
import { selectedInputFileIds, type StagedInputsSnapshot } from "./input-staging";

/** Identity-only approval evidence. Filesystem bytes are checked at execution. */
export async function captureApprovedInputEvidence(tx: Prisma.TransactionClient, input: {
  planId: string; runId: string; revision: number; ownerId: string; projectId: string; inputHash: string;
}): Promise<StagedInputsSnapshot> {
  const plan = await tx.analysisPlan.findFirst({ where: { id: input.planId, userId: input.ownerId, projectId: input.projectId, status: "locked" } });
  if (!plan) throw new Error("approval_input_metadata_changed");
  const params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  const ids = selectedInputFileIds(params);
  if (ids.length > 12 || new Set(ids).size !== ids.length) throw new Error("approval_input_metadata_changed");
  const files = ids.length ? await tx.projectFile.findMany({
    where: { id: { in: ids }, projectId: input.projectId, project: { userId: input.ownerId } },
    select: { id: true, name: true, kind: true, relPath: true, size: true, sha256: true }, orderBy: { id: "asc" },
  }) : [];
  try {
    if (hashPlanInputRecords(plan, files) !== input.inputHash) throw new Error("approval_input_metadata_changed");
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
