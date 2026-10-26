import { createHash, randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";

export const AGENT_ENGINE_VERSION = "biogenius-biomni-runtime-v1";
export const RUN_TERMINAL = new Set(["completed", "failed", "cancelled"]);

export function digest(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export async function appendRunEvent(runId: string, type: string, payload: unknown) {
  // Concurrent producers may race on MAX(seq); the unique key arbitrates and
  // the bounded retry keeps the event stream strictly ordered.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const last = await tx.agentRunEvent.findFirst({ where: { runId }, orderBy: { seq: "desc" }, select: { seq: true } });
        return tx.agentRunEvent.create({
          data: { id: randomUUID(), runId, seq: (last?.seq ?? 0) + 1, type, payloadJson: JSON.stringify(payload ?? {}) },
        });
      });
    } catch (error) {
      if (attempt === 4 || !isUniqueConflict(error)) throw error;
    }
  }
  throw new Error("event_sequence_conflict");
}

function isUniqueConflict(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002");
}

export type HashableInputPlan = {
  id: string; projectId: string; pipelineId: string; paramsJson: string; cpus: number; memMb: number; timeSec: number; sampleCount?: number;
};
export type HashableInputFile = { id: string; name: string; kind: string; relPath: string; size: bigint; sha256: string };

/** Hash exactly the file records read in the same approval transaction. */
export function hashPlanInputRecords(plan: HashableInputPlan, files: readonly HashableInputFile[]): string {
  let params: Record<string, unknown> = {};
  try { params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>; } catch { throw new Error("plan_params_invalid"); }
  const ids = Array.isArray(params.inputFileIds) ? params.inputFileIds.filter((x): x is string => typeof x === "string") : [];
  if (files.length !== ids.length) throw new Error("plan_input_binding_invalid");
  return digest({ planId: plan.id, projectId: plan.projectId, pipelineId: plan.pipelineId, params, cpus: plan.cpus, memMb: plan.memMb, timeSec: plan.timeSec, ...(plan.sampleCount !== undefined ? { sampleCount: plan.sampleCount } : {}), files: files.map((file) => ({ ...file, size: file.size.toString() })) });
}

export async function hashPlanInputs(plan: HashableInputPlan) {
  let params: Record<string, unknown> = {};
  try { params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>; } catch { throw new Error("plan_params_invalid"); }
  const ids = Array.isArray(params.inputFileIds) ? params.inputFileIds.filter((x): x is string => typeof x === "string") : [];
  const files = ids.length
    ? await prisma.projectFile.findMany({ where: { id: { in: ids }, projectId: plan.projectId }, select: { id: true, name: true, kind: true, relPath: true, size: true, sha256: true }, orderBy: { id: "asc" } })
    : [];
  return hashPlanInputRecords(plan, files);
}

export async function getOwnedRun(userId: string, runId: string) {
  return prisma.agentRun.findFirst({ where: { id: runId, userId } });
}

