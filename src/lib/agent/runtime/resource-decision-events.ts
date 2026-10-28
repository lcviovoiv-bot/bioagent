import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { requireMountsForPlan, verifyReferenceMountSnapshot } from "./reference-mounts";

/** Proposed internal observation contract, not part of the current A1 RPC.
 * Only approved reference-registry identities are supported. The caller must
 * authenticate the producer, fence its worker lease and bind its dispatch.
 * This helper does not authorize execution or assert that a worker used it. */
export const RESOURCE_DECISION_EVENT = "resource_decision_v1";
type Decision = { source: "reference_registry"; resourceId: string; version: string; manifestSha256: string; decision: "selected" | "rejected" };
type Observation = { schema: 1; runId: string; revision: number; inputHash: string; decisions: Decision[] };

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const keysAre = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
function parse(raw: unknown): Observation {
  if (!plain(raw) || !keysAre(raw, ["schema", "runId", "revision", "inputHash", "decisions"]) || raw.schema !== 1 ||
    typeof raw.runId !== "string" || !raw.runId || raw.runId.length > 128 ||
    !Number.isSafeInteger(raw.revision) || (raw.revision as number) < 1 ||
    typeof raw.inputHash !== "string" || !/^[a-f0-9]{64}$/.test(raw.inputHash) ||
    !Array.isArray(raw.decisions) || raw.decisions.length < 1 || raw.decisions.length > 32) throw new Error("resource_decision_invalid");
  const seen = new Set<string>();
  for (const d of raw.decisions) {
    if (!plain(d) || !keysAre(d, ["source", "resourceId", "version", "manifestSha256", "decision"]) || d.source !== "reference_registry" ||
      typeof d.resourceId !== "string" || !d.resourceId || typeof d.version !== "string" || !d.version ||
      typeof d.manifestSha256 !== "string" || !/^[a-f0-9]{64}$/.test(d.manifestSha256) ||
      (d.decision !== "selected" && d.decision !== "rejected") || seen.has(d.resourceId)) throw new Error("resource_decision_invalid");
    seen.add(d.resourceId);
  }
  return raw as Observation;
}

async function loadApproval(db: PrismaClient | Prisma.TransactionClient, observation: Observation) {
    const run = await db.agentRun.findUnique({ where: { id: observation.runId } });
    if (!run?.approvedPlanRevisionId || run.inputHash !== observation.inputHash) throw new Error("resource_decision_approval_mismatch");
    const project = await db.project.findFirst({ where: { id: run.projectId, userId: run.userId }, select: { id: true } });
    const revision = await db.agentPlanRevision.findFirst({ where: { id: run.approvedPlanRevisionId, runId: run.id, revision: observation.revision, status: "approved", inputHash: run.inputHash, approvedByUserId: run.userId } });
    if (!project || !revision?.approvedAt) throw new Error("resource_decision_approval_mismatch");
    const event = await db.agentRunEvent.findFirst({ where: { runId: run.id, type: "approval_evidence" }, orderBy: { seq: "desc" } });
    if (!event) throw new Error("resource_decision_approval_missing");
    let evidence: unknown, plan: unknown;
    try { evidence = JSON.parse(event.payloadJson); plan = JSON.parse(revision.planJson); } catch { throw new Error("resource_decision_approval_invalid"); }
    if (!plain(evidence) || evidence.revision !== revision.revision || evidence.inputHash !== run.inputHash || evidence.approvedByUserId !== run.userId || !plain(plan) || !plain(plan.params)) throw new Error("resource_decision_approval_mismatch");
    return { run, revision, event, evidence, params: plan.params };
}

/** Validates and appends one event atomically with the stored approval read.
 * `registryRoot` is trusted server configuration, never an RPC field.
 * Retries/deduplication of producer deliveries are the future caller's duty. */
export async function appendResourceDecisionEvent(db: PrismaClient, raw: unknown, registryRoot?: string) {
  const observation = parse(raw);
  const approved = await loadApproval(db, observation);
  const required = requireMountsForPlan(approved.params, approved.evidence);
  const verified = await verifyReferenceMountSnapshot({ snapshot: approved.evidence.referenceMounts, runId: approved.run.id, ownerId: approved.run.userId, projectId: approved.run.projectId, inputHash: approved.run.inputHash, revision: approved.revision.revision, registryRoot });
  if (required.mounts.length !== verified.mounts.length) throw new Error("resource_decision_approval_mismatch");
  for (const d of observation.decisions) {
    if (!verified.mounts.some((m) => m.resourceId === d.resourceId && m.version === d.version && m.manifestSha256 === d.manifestSha256)) throw new Error("resource_decision_unknown_resource");
  }
  return db.$transaction(async (tx) => {
    const current = await loadApproval(tx, observation);
    if (current.run.userId !== approved.run.userId || current.run.projectId !== approved.run.projectId || current.revision.id !== approved.revision.id || current.revision.planJson !== approved.revision.planJson || current.event.id !== approved.event.id || current.event.payloadJson !== approved.event.payloadJson) throw new Error("resource_decision_approval_changed");
    const run = current.run;
    const last = await tx.agentRunEvent.findFirst({ where: { runId: run.id }, orderBy: { seq: "desc" }, select: { seq: true } });
    return tx.agentRunEvent.create({ data: { id: randomUUID(), runId: run.id, seq: (last?.seq ?? 0) + 1, type: RESOURCE_DECISION_EVENT, payloadJson: JSON.stringify(observation) } });
  }, { timeout: 30000 });
}
