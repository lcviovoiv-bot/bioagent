import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { requireMountsForPlan, verifyReferenceMountSnapshot } from "./reference-mounts";

/** Proposed internal observation contract, not part of the current A1 RPC.
 * Only approved reference-registry identities are supported. The caller must
 * authenticate the producer, fence its worker lease and bind its dispatch.
 * This helper does not authorize execution or assert that a worker used it. */
export const RESOURCE_DECISION_EVENT = "resource_decision_v2";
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

// A prepared handle is local to this process and cannot be reconstructed from
// caller JSON. This binds the transaction to the exact verified observation.
const prepared = new WeakMap<object, { observation: Observation; approved: Awaited<ReturnType<typeof loadApproval>> }>();
export type PreparedResourceDecision = { readonly __resourceDecision: unique symbol };

/** `registryRoot` is trusted server configuration, never an RPC field.
 * Verify outside the transaction; do not hold DB locks while hashing files. */
export async function prepareResourceDecision(db: PrismaClient, raw: unknown, registryRoot?: string): Promise<PreparedResourceDecision> {
  const observation = parse(JSON.parse(JSON.stringify(raw)) as unknown);
  const approved = await loadApproval(db, observation);
  const required = requireMountsForPlan(approved.params, approved.evidence);
  const verified = await verifyReferenceMountSnapshot({ snapshot: approved.evidence.referenceMounts, runId: approved.run.id, ownerId: approved.run.userId, projectId: approved.run.projectId, inputHash: approved.run.inputHash, revision: approved.revision.revision, registryRoot });
  if (required.mounts.length !== verified.mounts.length) throw new Error("resource_decision_approval_mismatch");
  for (const d of observation.decisions) {
    if (!verified.mounts.some((m) => m.resourceId === d.resourceId && m.version === d.version && m.manifestSha256 === d.manifestSha256)) throw new Error("resource_decision_unknown_resource");
  }
  const handle = Object.freeze({}) as PreparedResourceDecision;
  // Deep-copy validated JSON so later caller mutation cannot alter the result.
  prepared.set(handle, { observation: JSON.parse(JSON.stringify(observation)) as Observation, approved });
  return handle;
}

/** Call inside the caller's existing DB transaction. The caller authenticates
 * the producer, verifies requestDigest against the exact trusted dispatch and
 * supplies a stable producer deliveryId. The helper cannot prove these facts.
 * The conditional lease write fences this event atomically with the caller's
 * transaction. On a transaction conflict the caller must retry the WHOLE
 * transaction, using the same prepared handle and delivery identity.
 * v2 uses a deterministic event id; v1 events are not deduplicated against v2.
 * Replay still requires the current valid lease and unchanged approval, even
 * when the same event was already committed. Registry verification is only
 * point-in-time: a caller must ensure registry immutability and reverify at
 * execution as appropriate; a prepared handle is not an ongoing integrity proof. */
export async function appendPreparedResourceDecisionTx(tx: Prisma.TransactionClient, handle: PreparedResourceDecision, binding: { leaseToken: string; requestDigest: string; deliveryId: string }) {
  const value = prepared.get(handle);
  if (!value) throw new Error("resource_decision_not_prepared");
  if (!binding || typeof binding.leaseToken !== "string" || !binding.leaseToken || typeof binding.requestDigest !== "string" || !/^[a-f0-9]{64}$/.test(binding.requestDigest) || typeof binding.deliveryId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(binding.deliveryId)) throw new Error("resource_decision_binding_invalid");
  const { observation, approved } = value;
  const payload = { schema: 2, runId: observation.runId, revision: observation.revision, inputHash: observation.inputHash, requestDigest: binding.requestDigest, deliveryId: binding.deliveryId, decisions: observation.decisions.map((d) => ({ source: d.source, resourceId: d.resourceId, version: d.version, manifestSha256: d.manifestSha256, decision: d.decision })) };
  const payloadJson = JSON.stringify(payload);
  const id = `rd2_${createHash("sha256").update(JSON.stringify([observation.runId, binding.deliveryId])).digest("hex")}`;
  const fenced = await tx.agentRun.updateMany({ where: { id: observation.runId, status: "running", cancelRequestedAt: null, workerLeaseToken: binding.leaseToken, workerLeaseUntil: { gt: new Date() } }, data: { workerLeaseToken: binding.leaseToken } });
  if (fenced.count !== 1) throw new Error("resource_decision_lease_lost");
    const current = await loadApproval(tx, observation);
    if (current.run.userId !== approved.run.userId || current.run.projectId !== approved.run.projectId || current.revision.id !== approved.revision.id || current.revision.planJson !== approved.revision.planJson || current.event.id !== approved.event.id || current.event.payloadJson !== approved.event.payloadJson) throw new Error("resource_decision_approval_changed");
    const run = current.run;
  const previous = await tx.agentRunEvent.findUnique({ where: { id } });
  if (previous) {
    if (previous.runId !== run.id || previous.type !== RESOURCE_DECISION_EVENT || previous.payloadJson !== payloadJson) throw new Error("resource_decision_delivery_conflict");
    return previous;
  }
  const last = await tx.agentRunEvent.findFirst({ where: { runId: run.id }, orderBy: { seq: "desc" }, select: { seq: true } });
  return tx.agentRunEvent.create({ data: { id, runId: run.id, seq: (last?.seq ?? 0) + 1, type: RESOURCE_DECISION_EVENT, payloadJson } });
}
