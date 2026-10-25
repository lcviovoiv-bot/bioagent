import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { digest, hashPlanInputs } from "@/lib/agent/runtime/store";
import { collectReviewedResult, prepareReviewedTool, ReviewedExecutionStopped } from "./reviewed-adapter";
import { resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";
import { validateArtifactManifest } from "@/lib/agent/runtime/artifact";
import { reviewRuntimePlan, verifyRuntimeSubmission } from "@/lib/agent/runtime/preflight";
import {
  REFERENCE_MOUNT_SNAPSHOT_SCHEMA,
  requireMountsForPlan,
  verifyReferenceMountSnapshot,
  type ResolvedReferenceMount,
} from "@/lib/agent/runtime/reference-mounts";
import { executeApprovedPlan, getApprovedRunStatus, isRpcPreExecutionFailureCode, type ExecutionResult, type RemoteExecutionStatus } from "./adapter";
import { assertRuntimeFunded, closeRuntimeBilling, reconcileRuntimeBilling } from "@/lib/agent/runtime/billing";
import { approveStagedInputsOrThrow, hasStagedInputs, stageApprovedInputs, type StagedInputsSnapshot } from "@/lib/agent/runtime/input-staging";

const LEASE_MS = 60_000;
const UNKNOWN_RECONCILE_BATCH = 3;

export type WorkerOptions = { pollMs?: number; once?: boolean; signal?: AbortSignal };

class LeaseLostError extends Error {}
class CancellationRequestedError extends Error {}

/** Claim one approved run. Expired executions are quarantined, never replayed. */
export async function workOneAgentRun(
  // Deterministic test seam; production worker callers omit this argument.
  executeAdapter: typeof executeApprovedPlan = executeApprovedPlan,
): Promise<boolean> {
  await reconcileRuntimeBilling();
  if (await reconcileUnknownExecutions()) return true;
  const now = new Date();
  const candidate = await prisma.agentRun.findFirst({
    where: { OR: [
      { status: "queued", cancelRequestedAt: null },
      { status: "running", workerLeaseUntil: { lte: now } },
      { status: "cancelling", workerLeaseUntil: { lte: now } },
    ] },
    orderBy: { createdAt: "asc" },
  });
  if (!candidate) return false;
  if (candidate.status !== "queued") {
    // We cannot know whether a remote A1 process survived its caller's lease.
    // Keep the bill and concurrency reservation open for explicit reconciliation.
    const changed = await prisma.$transaction(async (tx) => {
      const quarantined = await tx.agentRun.updateMany({
        where: { id: candidate.id, status: candidate.status, workerLeaseUntil: { lte: now } },
        data: { status: "execution_unknown", errorCode: "execution_outcome_unknown", workerLeaseToken: null, workerLeaseUntil: null },
      });
      if (quarantined.count === 1) await appendEventTx(tx, candidate.id, "execution_outcome_unknown", { reason: "worker_lease_expired" });
      return quarantined.count;
    });
    return changed === 1;
  }

  const leaseToken = randomUUID();
  const claimed = await prisma.agentRun.updateMany({
    where: { id: candidate.id, status: "queued", cancelRequestedAt: null },
    data: { status: "running", workerLeaseToken: leaseToken, workerLeaseUntil: new Date(Date.now() + LEASE_MS), attempt: { increment: 1 }, startedAt: candidate.startedAt ?? now },
  });
  if (claimed.count !== 1) return false;
  try {
    await withLease(candidate.id, leaseToken, async (tx) => appendEventTx(tx, candidate.id, "worker_started", { attempt: candidate.attempt + 1 }));
  } catch (error) {
    if (error instanceof LeaseLostError) return false;
    if (error instanceof CancellationRequestedError) return finalizeCancelled(candidate.id, leaseToken);
    throw error;
  }

  const revision = candidate.approvedPlanRevisionId
    ? await prisma.agentPlanRevision.findFirst({ where: { id: candidate.approvedPlanRevisionId, runId: candidate.id, status: "approved" } })
    : null;
  if (!revision) return failPreStart(candidate.id, leaseToken, "approved_revision_missing");
  const project = await prisma.project.findFirst({ where: { id: candidate.projectId, userId: candidate.userId }, select: { id: true } });
  if (!project) return failPreStart(candidate.id, leaseToken, "project_ownership_changed");
  let plan: Record<string, unknown>;
  try { plan = JSON.parse(revision.planJson) as Record<string, unknown>; }
  catch { return failPreStart(candidate.id, leaseToken, "approved_plan_invalid"); }
  let budget: { cpuSeconds: number; memoryMb: number; maxToolCalls: number };
  try { budget = JSON.parse(revision.budgetJson) as typeof budget; }
  catch { return failPreStart(candidate.id, leaseToken, "approved_budget_invalid"); }

  const controller = new AbortController();
  const beforeStart = await prisma.agentRun.findFirst({ where: { id: candidate.id }, select: { cancelRequestedAt: true, status: true, workerLeaseToken: true } });
  if (beforeStart?.workerLeaseToken !== leaseToken) return false;
  if (beforeStart.cancelRequestedAt || beforeStart.status === "cancelling") return finalizeCancelled(candidate.id, leaseToken);

  let activeInvocation: string | null = null;
  let invocationIndex = 0;
  let executionStarted = false;
  let fixedProcessClosed = false;
  const heartbeat = setInterval(() => { void heartbeatRun(candidate.id, leaseToken, controller); }, 15_000);
  try {
    const approvedPlan = candidate.planId ? await prisma.analysisPlan.findFirst({ where: { id: candidate.planId, userId: candidate.userId, projectId: candidate.projectId } }) : null;
    if (!approvedPlan || approvedPlan.status !== "locked" || await hashPlanInputs(approvedPlan) !== candidate.inputHash) throw new Error("approved_plan_inputs_changed");
    const params = plan.params && typeof plan.params === "object" ? plan.params as Record<string, unknown> : {};
    const snapshotHash = await hashPlanInputs({ ...approvedPlan, pipelineId: String(plan.pipelineId), paramsJson: JSON.stringify(params), cpus: Number(plan.cpus), memMb: Number(plan.memMb), timeSec: Number(plan.timeSec) });
    if (snapshotHash !== candidate.inputHash) throw new Error("approved_snapshot_changed");
    verifyRuntimeSubmission(params, plan.submissionBundle);
    // WB5B: reconcile reference mounts against the approval evidence and
    // re-verify them server-side before any execution starts. A plan pinning
    // referenceBindings without a matching snapshot (or with a snapshot that
    // no longer matches the registry truth) fails closed here.
    const mountEvidence = (params.scientificDesign !== undefined || params.referenceBindings !== undefined)
      ? await prisma.agentRunEvent.findFirst({ where: { runId: candidate.id, type: "approval_evidence" }, orderBy: { seq: "desc" } })
      : null;
    const evidencePayload = mountEvidence ? JSON.parse(mountEvidence.payloadJson) as Record<string, unknown> : {};
    let verifiedReferenceMounts: ResolvedReferenceMount[] | undefined;
    if (params.referenceBindings !== undefined || evidencePayload.referenceMounts !== undefined) {
      const required = requireMountsForPlan(params, evidencePayload);
      if (required.mounts.length > 0) {
        const verified = await verifyReferenceMountSnapshot({
          snapshot: { schema: REFERENCE_MOUNT_SNAPSHOT_SCHEMA, runId: required.evidence.runId, ownerId: required.evidence.ownerId, projectId: required.evidence.projectId, inputHash: required.evidence.inputHash, revision: required.evidence.revision, mounts: required.mounts },
          runId: candidate.id, ownerId: candidate.userId, projectId: candidate.projectId, inputHash: candidate.inputHash, revision: revision.revision,
        });
        verifiedReferenceMounts = verified.mounts;
        await withLease(candidate.id, leaseToken, async (tx) => {
          await appendEventTx(tx, candidate.id, "worker_observation", { adapter: "reference-mounts", state: "verified_contract", mounts: verified.mounts.map((mount) => ({ containerAlias: mount.containerAlias, readOnly: true, isolation: mount.isolation })) });
        });
      }
    }
    if (params.scientificDesign !== undefined) {
      const evidence = mountEvidence;
      if (!evidence) throw new Error("scientific_approval_evidence_missing");
      const record = JSON.parse(evidence.payloadJson) as { revision?: number; inputHash?: string; approvedByUserId?: string; scientificReview?: { acknowledgedWarnings?: string[]; fingerprint?: string } };
      const reviewed = reviewRuntimePlan(params, record.scientificReview?.acknowledgedWarnings ?? []);
      if (!reviewed.submittable || reviewed.fingerprint !== record.scientificReview?.fingerprint || record.revision !== revision.revision || record.inputHash !== candidate.inputHash || record.approvedByUserId !== candidate.userId) throw new Error("scientific_approval_evidence_changed");
    }
    // WB5S: stage the approved input files. Turn the pinned inputFileIds back
    // into REAL bytes, verify size/hash/owner/project/dedup/budget, and refuse
    // symlink/hardlink substitution. The actual Linux mount into the isolated
    // A1 project-private directory is the worker's boundary (WB1S); until a
    // verified consumer exists, non-empty staging fails closed rather than
    // handing the A1 bare file names.
    let stagedInputs: StagedInputsSnapshot | undefined;
    if (hasStagedInputs(params)) {
      stagedInputs = (await stageApprovedInputs({
        runId: candidate.id, ownerId: candidate.userId, projectId: candidate.projectId,
        inputHash: candidate.inputHash, revision: revision.revision, params,
      })).snapshot;
      await withLease(candidate.id, leaseToken, async (tx) => {
        await appendEventTx(tx, candidate.id, "worker_observation", { adapter: "input-staging", state: "verified", inputs: stagedInputs!.inputs.map((entry) => ({ fileId: entry.fileId, name: entry.name, sha256: entry.sha256, sizeBytes: entry.sizeBytes })) });
      });
      const reviewedInlineSandbox = params.execution === "reviewed-upstream-tool" &&
        process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY?.trim() === "bwrap-cgroup-v2-deny-v1";
      approveStagedInputsOrThrow(stagedInputs, reviewedInlineSandbox ? "reviewed-inline-sandbox-v1" : undefined);
    }
    const billingJob = await assertRuntimeFunded(candidate.id);
    await withLease(candidate.id, leaseToken, async (tx) => {
      await tx.job.update({ where: { id: billingJob.id }, data: { status: "running", startedAt: candidate.startedAt ?? now } });
      await appendEventTx(tx, candidate.id, "worker_observation", { adapter: "configured-boundary-check", state: "starting" });
    });
    executionStarted = true;
    const result = await executeAdapter({
      runId: candidate.id, inputHash: candidate.inputHash, revision: revision.revision,
      budget, plan, userId: candidate.userId, projectId: candidate.projectId, signal: controller.signal,
      ...(verifiedReferenceMounts ? { referenceMounts: verifiedReferenceMounts } : {}),
      ...(stagedInputs ? { stagedInputs } : {}),
      onEvent: async (type, payload) => {
        await withLease(candidate.id, leaseToken, async (tx) => {
          if (type === "tool_start" && payload && typeof payload === "object") {
            const row = payload as { toolName?: string };
            const params = plan.params && typeof plan.params === "object" ? plan.params as Record<string, unknown> : {};
            const args = plan.biomniArgs ?? params.biomniArgs ?? {};
            const callId = `r${revision.revision}-tool${++invocationIndex}`;
            activeInvocation = callId;
            await tx.agentToolInvocation.create({ data: { id: randomUUID(), runId: candidate.id, callId, toolName: row.toolName || "unknown", argsDigest: digest(args), status: "started" } });
          }
          if (type === "tool_result" && activeInvocation) {
            await tx.agentToolInvocation.updateMany({ where: { runId: candidate.id, callId: activeInvocation, status: "started" }, data: { status: "completed", resultJson: JSON.stringify(payload), endedAt: new Date() } });
          }
          if (type === "reviewed_remote_dispatch") {
            const row = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
            const frozenInput = stagedInputs?.inputs[0];
            const expectedPlanDigest = approvedSnapshotDigest(
              { id: candidate.id, inputHash: candidate.inputHash },
              { revision: revision.revision, budgetJson: JSON.stringify(budget), planJson: JSON.stringify(plan) },
            );
            if (params.execution !== "reviewed-upstream-tool" || !frozenInput ||
              row.schema !== 1 || row.runId !== candidate.id || row.inputHash !== candidate.inputHash ||
              row.revision !== revision.revision || row.fileId !== frozenInput.fileId ||
              row.fileSha256 !== frozenInput.sha256 || row.fileSizeBytes !== frozenInput.sizeBytes ||
              row.tool !== params.reviewedTool || row.approvedPlanDigest !== expectedPlanDigest ||
              typeof row.requestDigest !== "string" || !/^[a-f0-9]{64}$/.test(row.requestDigest)) {
              throw new Error("reviewed_dispatch_receipt_invalid");
            }
            // Persist only fixed identity and digest fields. Never persist the
            // DNA parameter that was included in the authenticated RPC body.
            await appendEventTx(tx, candidate.id, type, {
              schema: 1, runId: candidate.id, inputHash: candidate.inputHash, revision: revision.revision,
              tool: row.tool, fileId: row.fileId, fileSha256: row.fileSha256, fileSizeBytes: row.fileSizeBytes,
              approvedPlanDigest: row.approvedPlanDigest, requestDigest: row.requestDigest,
            });
            return;
          }
          await appendEventTx(tx, candidate.id, type, payload);
        });
      },
    });

    // This adapter returns only after the sole fixed-function child closes.
    fixedProcessClosed = params.execution === "reviewed-upstream-tool";
    await verifyResultArtifacts(candidate.id, result);
    const finalized = await finalizeExecution(candidate.id, leaseToken, candidate.userId, candidate.projectId, result);
    if (finalized === "lost") return false;
    await closeRuntimeBilling(candidate.id, finalized === "completed" ? "completed" : "cancelled");
    return true;
  } catch (error) {
    const current = await prisma.agentRun.findFirst({ where: { id: candidate.id }, select: { cancelRequestedAt: true, status: true, workerLeaseToken: true } });
    // A stale worker must have no authority over events, invocations, artifacts, or funds.
    if (current?.workerLeaseToken !== leaseToken) return false;
    if (current.cancelRequestedAt || current.status === "cancelling") {
      if (executionStarted && !fixedProcessClosed && !(error instanceof ReviewedExecutionStopped) && !isConfirmedPreExecutionFailure(error)) {
        await markExecutionUnknown(candidate.id, leaseToken);
        return true;
      }
      return finalizeCancelled(candidate.id, leaseToken);
    }
    if (executionStarted && error instanceof Error && error.message === "a1_execution_outcome_unknown") {
      await markExecutionUnknown(candidate.id, leaseToken);
      return true;
    }
    const code = error instanceof Error ? error.message.slice(0, 120) : "worker_execution_failed";
    if (error instanceof LeaseLostError || error instanceof CancellationRequestedError) return false;
    return failRun(candidate.id, leaseToken, code);
  } finally {
    clearInterval(heartbeat);
  }
}

/** Match Python json.dumps(sort_keys=True, separators=(',', ':'), ensure_ascii=False). */
function pythonCanonicalJson(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError("rpc_snapshot_number_invalid");
    const rawJson = JSON.stringify(value);
    // Python loads an integer JSON token as int and preserves its exact decimal
    // digits. Do not round it through Number -> BigInt (which can expose the
    // binary float approximation). Exponent/decimal tokens load as float.
    if (!/[.eE]/.test(rawJson)) return rawJson;
    const raw = value.toString();
    const abs = Math.abs(value);
    const unsignedRaw = raw.startsWith("-") ? raw.slice(1) : raw;
    let mantissa = unsignedRaw;
    let exponent = 0;
    const expIndex = unsignedRaw.search(/[eE]/);
    if (expIndex >= 0) {
      mantissa = unsignedRaw.slice(0, expIndex);
      exponent = Number(unsignedRaw.slice(expIndex + 1));
    }
    const digitsBeforePoint = mantissa.indexOf(".") < 0 ? mantissa.length : mantissa.indexOf(".");
    const sourceDigits = mantissa.replace(".", "");
    const leadingZeroes = sourceDigits.match(/^0*/)?.[0].length ?? 0;
    const digits = sourceDigits.slice(leadingZeroes).replace(/0+$/, "") || "0";
    const scientificExponent = digitsBeforePoint + exponent - leadingZeroes - 1;
    const sign = raw.startsWith("-") ? "-" : "";
    // ECMAScript and Python use the same shortest digits; only notation
    // thresholds and exponent zero-padding differ for finite JSON floats.
    if (abs !== 0 && (abs < 1e-4 || abs >= 1e16)) {
      const significant = digits.replace(/0+$/, "") || "0";
      const scientificMantissa = significant.length === 1 ? significant : `${significant[0]}.${significant.slice(1)}`;
      return `${sign}${scientificMantissa}e${scientificExponent < 0 ? "-" : "+"}${String(Math.abs(scientificExponent)).padStart(2, "0")}`;
    }
    const decimalPosition = scientificExponent + 1;
    const fixed = decimalPosition <= 0
      ? `0.${"0".repeat(-decimalPosition)}${digits}`
      : decimalPosition >= digits.length
        ? `${digits}${"0".repeat(decimalPosition - digits.length)}`
        : `${digits.slice(0, decimalPosition)}.${digits.slice(decimalPosition)}`;
    return `${sign}${fixed}`;
  }
  if (Array.isArray(value)) return `[${value.map(pythonCanonicalJson).join(",")}]`;
  if (typeof value !== "object") throw new TypeError("rpc_snapshot_not_json");
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort((left, right) => {
    const a = Array.from(left, (character) => character.codePointAt(0)!);
    const b = Array.from(right, (character) => character.codePointAt(0)!);
    for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
      if (a[index] !== b[index]) return a[index] - b[index];
    }
    return a.length - b.length;
  });
  return `{${keys.map((key) => `${JSON.stringify(key)}:${pythonCanonicalJson(record[key])}`).join(",")}}`;
}

export function computeRpcRequestDigest(snapshot: {
  runId: string; inputHash: string; revision: number; budget: unknown; plan: unknown;
}): string {
  const clean = { runId: snapshot.runId, inputHash: snapshot.inputHash, revision: snapshot.revision, budget: snapshot.budget, plan: snapshot.plan };
  return createHash("sha256").update(pythonCanonicalJson(clean), "utf8").digest("hex");
}

function approvedSnapshotDigest(run: { id: string; inputHash: string }, revision: { revision: number; budgetJson: string; planJson: string }): string {
  return computeRpcRequestDigest({
    runId: run.id, inputHash: run.inputHash, revision: revision.revision,
    budget: JSON.parse(revision.budgetJson), plan: JSON.parse(revision.planJson),
  });
}

type ReviewedDispatchReceipt = {
  schema: 1; runId: string; inputHash: string; revision: number; tool: string;
  fileId: string; fileSha256: string; fileSizeBytes: number; approvedPlanDigest: string; requestDigest: string;
};

function parseReviewedDispatchReceipt(value: unknown): ReviewedDispatchReceipt | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.schema !== 1 || typeof row.runId !== "string" || typeof row.inputHash !== "string" ||
      !Number.isSafeInteger(row.revision) || !["find_restriction_sites", "pcr_simple"].includes(String(row.tool)) ||
      typeof row.fileId !== "string" || !/^[a-f0-9]{64}$/.test(String(row.fileSha256)) ||
      !Number.isSafeInteger(row.fileSizeBytes) || Number(row.fileSizeBytes) <= 0 || Number(row.fileSizeBytes) > 1_100_000 ||
      typeof row.approvedPlanDigest !== "string" || !/^[a-f0-9]{64}$/.test(row.approvedPlanDigest) ||
      typeof row.requestDigest !== "string" || !/^[a-f0-9]{64}$/.test(row.requestDigest)) return null;
  return row as ReviewedDispatchReceipt;
}

async function prepareReviewedRecovery(input: {
  run: { id: string; inputHash: string; userId: string; projectId: string };
  revision: { revision: number; planJson: string; budgetJson: string };
  plan: Record<string, unknown>; receipt: ReviewedDispatchReceipt;
}) {
  const { run, revision, plan, receipt } = input;
  let budget: { cpuSeconds: number; memoryMb: number; maxToolCalls: number };
  try { budget = JSON.parse(revision.budgetJson); }
  catch { return null; }
  if (!budget || !Number.isSafeInteger(budget.cpuSeconds) || !Number.isSafeInteger(budget.memoryMb) ||
      !Number.isSafeInteger(budget.maxToolCalls) || receipt.runId !== run.id || receipt.inputHash !== run.inputHash ||
      receipt.revision !== revision.revision || receipt.approvedPlanDigest !== approvedSnapshotDigest(run, revision)) return null;
  const params = plan.params && typeof plan.params === "object" ? plan.params as Record<string, unknown> : {};
  if (params.execution !== "reviewed-upstream-tool" || params.reviewedTool !== receipt.tool) return null;
  const signal = new AbortController().signal;
  const approved = { runId: run.id, inputHash: run.inputHash, revision: revision.revision, budget,
    plan, userId: run.userId, projectId: run.projectId, signal, onEvent: async () => undefined };
  try {
    const prepared = await prepareReviewedTool(approved);
    if (prepared.tool !== receipt.tool || prepared.uploaded.fileId !== receipt.fileId ||
        prepared.uploaded.sha256 !== receipt.fileSha256 || prepared.uploaded.sizeBytes !== receipt.fileSizeBytes) return null;
    const remotePlan = { ...plan, params: { ...params, biomniArgs: prepared.args } };
    const actualWireDigest = computeRpcRequestDigest({ runId: run.id, inputHash: run.inputHash,
      revision: revision.revision, budget, plan: remotePlan });
    if (actualWireDigest !== receipt.requestDigest) return null;
    return { approved, prepared, actualWireDigest };
  } catch { return null; }
}

/**
 * Bounded, fair recovery of unknown remote executions. Every result is read
 * only from the authenticated RPC status API and bound to the approved
 * request digest before a local terminal CAS can occur.
 */
async function reconcileUnknownExecutions(): Promise<number> {
  const candidates = await prisma.agentRun.findMany({
    where: { status: "execution_unknown", billingSettledAt: null },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: UNKNOWN_RECONCILE_BATCH,
  });
  let resolved = 0;
  for (const run of candidates) {
    try {
      const revision = run.approvedPlanRevisionId
        ? await prisma.agentPlanRevision.findFirst({ where: { id: run.approvedPlanRevisionId, runId: run.id, status: "approved" } })
        : null;
      if (!revision) continue;
      let approvedPlan: Record<string, unknown>;
      try { approvedPlan = JSON.parse(revision.planJson) as Record<string, unknown>; }
      catch { continue; }
      const params = approvedPlan.params && typeof approvedPlan.params === "object" ? approvedPlan.params as Record<string, unknown> : {};
      const approvedTool = typeof approvedPlan.biomniTool === "string" ? approvedPlan.biomniTool : typeof params.biomniTool === "string" ? params.biomniTool : "";
      if (approvedTool) continue; // Legacy in-process native tools never submitted remotely.
      let expectedDigest: string;
      try { expectedDigest = approvedSnapshotDigest(run, revision); }
      catch { continue; }
      let reviewedRecovery: Awaited<ReturnType<typeof prepareReviewedRecovery>> = null;
      if (params.execution === "reviewed-upstream-tool") {
        if (process.env.BIOGENIUS_REVIEWED_SANDBOX_POLICY?.trim() !== "bwrap-cgroup-v2-deny-v1") continue;
        const events = await prisma.agentRunEvent.findMany({ where: { runId: run.id, type: "reviewed_remote_dispatch" }, orderBy: { seq: "asc" }, take: 2 });
        if (events.length !== 1) continue;
        let rawReceipt: unknown;
        try { rawReceipt = JSON.parse(events[0].payloadJson); } catch { continue; }
        const receipt = parseReviewedDispatchReceipt(rawReceipt);
        if (!receipt || receipt.approvedPlanDigest !== expectedDigest) continue;
        reviewedRecovery = await prepareReviewedRecovery({ run, revision, plan: approvedPlan, receipt });
        if (!reviewedRecovery) continue;
      }
      const remote = await getApprovedRunStatus({ runId: run.id, revision: revision.revision });
      const expectedRemoteDigest = reviewedRecovery?.actualWireDigest ?? expectedDigest;
      if (!remote || remote.runId !== run.id || remote.revision !== revision.revision || remote.requestDigest !== expectedRemoteDigest) continue;
      let outcome = terminalRemoteOutcome(remote, run.startedAt, Boolean(reviewedRecovery), Boolean(run.cancelRequestedAt));
      if (reviewedRecovery && outcome?.status === "completed") {
        try {
          // Recovery can be polled more than once before the terminal CAS. Do
          // not append a per-attempt tool_result event; finalizeRecoveredExecution
          // records the artifact and completion exactly once.
          const recovered = await collectReviewedResult(reviewedRecovery.approved, reviewedRecovery.prepared, outcome.result.text);
          outcome = { ...outcome, result: recovered };
        } catch { continue; }
      }
      if (!outcome) continue;
      const changed = await finalizeRecoveredExecution(run, outcome);
      if (changed) {
        resolved += 1;
        try { await closeRuntimeBilling(run.id, outcome.status); }
        catch { /* terminal state is an outbox; the billing reconciler retries */ }
      }
    } catch {
      // A bad row or transient DB/RPC failure must not block other unknowns.
    } finally {
      // Rotate unresolved records behind their peers so a bounded batch is fair.
      await prisma.agentRun.updateMany({
        where: { id: run.id, status: "execution_unknown", updatedAt: run.updatedAt },
        data: { updatedAt: new Date() },
      }).catch(() => undefined);
    }
  }
  return resolved;
}

type RecoveredOutcome =
  | { status: "completed"; result: ExecutionResult; endedAt: Date }
  | { status: "failed" | "cancelled"; errorCode: string; endedAt: Date };

const REVIEWED_SANDBOX_TERMINAL_FAILURES = new Set([
  "sandbox_cpu_limit", "sandbox_timeout", "sandbox_output_limit", "sandbox_tool_failed",
  "sandbox_arguments_invalid", "sandbox_input_too_large", "sandbox_tool_not_allowed",
  "sandbox_budget_invalid",
]);

function terminalRemoteOutcome(remote: RemoteExecutionStatus, startedAt: Date | null, reviewedSandbox = false, locallyCancelled = false): RecoveredOutcome | null {
  if (!["completed", "failed", "cancelled"].includes(remote.status) || !remote.endedAt || !startedAt) return null;
  const endedAtMs = Date.parse(remote.endedAt);
  const startedAtMs = startedAt.getTime();
  if (!Number.isFinite(endedAtMs) || endedAtMs > Date.now() + 5 * 60_000 || endedAtMs < startedAtMs - 60_000) return null;
  const endedAt = new Date(endedAtMs);
  if (remote.status === "completed" && remote.response) return { status: "completed", result: remote.response, endedAt };
  if (remote.status === "failed" && isRpcPreExecutionFailureCode(remote.errorCode)) {
    return { status: "failed", errorCode: remote.errorCode, endedAt };
  }
  // The RPC persists these only after the fixed-tool backend has proved its
  // per-run cgroup empty and removed. Other runtime failures remain unknown.
  if (reviewedSandbox && remote.cleanupVerified === true && remote.status === "failed" && remote.errorCode && REVIEWED_SANDBOX_TERMINAL_FAILURES.has(remote.errorCode)) {
    return { status: "failed", errorCode: remote.errorCode, endedAt };
  }
  // A cancelled RPC row is terminal only if this control plane recorded the
  // corresponding user cancellation. A remote status alone cannot cancel or
  // refund a locally running approved job.
  if (reviewedSandbox && remote.cleanupVerified === true && locallyCancelled && remote.status === "cancelled" && remote.errorCode === "execution_cancelled") {
    return { status: "cancelled", errorCode: "execution_cancelled", endedAt };
  }
  return null;
}

async function finalizeRecoveredExecution(run: {
  id: string; userId: string; projectId: string; updatedAt: Date;
}, outcome: RecoveredOutcome): Promise<boolean> {
  if (outcome.status === "completed") await verifyResultArtifacts(run.id, outcome.result);
  return prisma.$transaction(async (tx) => {
    const status = outcome.status;
    const changed = await tx.agentRun.updateMany({
      where: { id: run.id, status: "execution_unknown", billingSettledAt: null, workerLeaseToken: null },
      data: {
        status,
        errorCode: outcome.status !== "completed" ? outcome.errorCode : null,
        endedAt: outcome.endedAt,
        workerLeaseToken: null,
        workerLeaseUntil: null,
      },
    });
    if (changed.count !== 1) return false;
    if (status === "completed") {
      for (const artifact of outcome.result.artifacts ?? []) {
        await tx.agentArtifact.create({ data: {
          id: randomUUID(), runId: run.id, ownerUserId: run.userId, projectId: run.projectId,
          name: artifact.name, uri: artifact.uri, mediaType: artifact.mediaType || "application/octet-stream",
          sizeBytes: BigInt(artifact.sizeBytes ?? 0), sha256: artifact.sha256,
          metadataJson: JSON.stringify(artifact.metadata ?? {}),
        } });
        await appendEventTx(tx, run.id, "artifact", { name: artifact.name, mediaType: artifact.mediaType, sizeBytes: artifact.sizeBytes, sha256: artifact.sha256 });
      }
      await tx.agentToolInvocation.updateMany({ where: { runId: run.id, status: "started" }, data: { status: "completed", resultJson: JSON.stringify({ recovered: true }), endedAt: new Date() } });
      await appendEventTx(tx, run.id, "completed", { text: outcome.result.text, recovered: true });
    } else if (status === "failed") {
      await tx.agentToolInvocation.updateMany({ where: { runId: run.id, status: "started" }, data: { status: "failed", errorCode: outcome.errorCode, endedAt: new Date() } });
      await appendEventTx(tx, run.id, "failed", { errorCode: outcome.errorCode, recovered: true });
    } else {
      await tx.agentToolInvocation.updateMany({ where: { runId: run.id, status: "started" }, data: { status: "cancelled", errorCode: outcome.errorCode, endedAt: new Date() } });
      await appendEventTx(tx, run.id, "cancelled", { reason: outcome.errorCode, recovered: true });
    }
    return true;
  });
}

async function verifyResultArtifacts(runId: string, result: ExecutionResult) {
  for (const artifact of result.artifacts ?? []) {
    const meta = artifact.metadata && typeof artifact.metadata === "object" ? artifact.metadata as Record<string, unknown> : {};
    const origin = meta.origin as { runId?: unknown } | undefined;
    if (origin?.runId !== runId || !validateArtifactManifest({ ...artifact, origin }).valid) throw new Error("artifact_manifest_invalid");
    await resolveRunArtifactBytes({ runId, uri: artifact.uri, sha256: artifact.sha256, sizeBytes: artifact.sizeBytes! });
  }
}

function isConfirmedPreExecutionFailure(error: unknown) {
  return error instanceof Error && (isRpcPreExecutionFailureCode(error.message) ||
    ["a1_adapter_unconfigured", "a1_adapter_requires_https", "tool_not_runnable_in_process"].includes(error.message));
}

async function withLease<T>(runId: string, leaseToken: string, action: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.agentRun.findFirst({ where: { id: runId }, select: { workerLeaseToken: true, status: true, cancelRequestedAt: true } });
    if (current?.workerLeaseToken !== leaseToken) throw new LeaseLostError("worker_lease_lost");
    if (current.status !== "running" || current.cancelRequestedAt) throw new CancellationRequestedError("worker_cancellation_requested");
    return action(tx);
  });
}

async function appendEventTx(tx: Prisma.TransactionClient, runId: string, type: string, payload: unknown) {
  const last = await tx.agentRunEvent.findFirst({ where: { runId }, orderBy: { seq: "desc" }, select: { seq: true } });
  return tx.agentRunEvent.create({ data: { id: randomUUID(), runId, seq: (last?.seq ?? 0) + 1, type, payloadJson: JSON.stringify(payload ?? {}) } });
}

async function heartbeatRun(runId: string, leaseToken: string, controller: AbortController) {
  const result = await prisma.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: "running", cancelRequestedAt: null }, data: { workerLeaseUntil: new Date(Date.now() + LEASE_MS) } }).catch(() => ({ count: 0 }));
  if (!result.count) controller.abort();
}

async function finalizeExecution(runId: string, leaseToken: string, userId: string, projectId: string, result: { text: string; artifacts?: Array<{ name: string; uri: string; mediaType?: string; sizeBytes?: number; sha256: string; metadata?: unknown }> }): Promise<"completed" | "cancelled" | "lost"> {
  return prisma.$transaction(async (tx) => {
    const current = await tx.agentRun.findFirst({ where: { id: runId }, select: { workerLeaseToken: true, status: true, cancelRequestedAt: true } });
    if (current?.workerLeaseToken !== leaseToken) return "lost";
    const cancelled = Boolean(current.cancelRequestedAt) || current.status === "cancelling";
    const status = cancelled ? "cancelled" : "completed";
    const changed = await tx.agentRun.updateMany({
      where: { id: runId, workerLeaseToken: leaseToken, status: current.status, ...(cancelled ? {} : { cancelRequestedAt: null }) },
      data: { status, endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null },
    });
    if (changed.count !== 1) return "lost";
    if (cancelled) {
      await tx.agentToolInvocation.updateMany({ where: { runId, status: "started" }, data: { status: "cancelled", errorCode: "cancelled", endedAt: new Date() } });
      await appendEventTx(tx, runId, "cancelled", { reason: "user_request" });
      return "cancelled";
    }
    for (const artifact of result.artifacts ?? []) {
      await tx.agentArtifact.create({ data: { id: randomUUID(), runId, ownerUserId: userId, projectId, name: artifact.name, uri: artifact.uri, mediaType: artifact.mediaType || "application/octet-stream", sizeBytes: BigInt(artifact.sizeBytes ?? 0), sha256: artifact.sha256, metadataJson: JSON.stringify(artifact.metadata ?? {}) } });
      await appendEventTx(tx, runId, "artifact", { name: artifact.name, mediaType: artifact.mediaType, sizeBytes: artifact.sizeBytes, sha256: artifact.sha256 });
    }
    await appendEventTx(tx, runId, "completed", { text: result.text });
    return "completed";
  });
}

async function finalizeCancelled(runId: string, leaseToken: string): Promise<boolean> {
  const changed = await prisma.$transaction(async (tx) => {
    const result = await tx.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: { in: ["running", "cancelling"] } }, data: { status: "cancelled", endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null } });
    if (result.count !== 1) return 0;
    await tx.agentToolInvocation.updateMany({ where: { runId, status: "started" }, data: { status: "cancelled", errorCode: "cancelled", endedAt: new Date() } });
    await appendEventTx(tx, runId, "cancelled", { reason: "user_request" });
    return result.count;
  });
  if (changed === 1) await closeRuntimeBilling(runId, "cancelled");
  return changed === 1;
}

async function markExecutionUnknown(runId: string, leaseToken: string) {
  await prisma.$transaction(async (tx) => {
    const changed = await tx.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: { in: ["running", "cancelling"] } }, data: { status: "execution_unknown", errorCode: "execution_outcome_unknown", workerLeaseToken: null, workerLeaseUntil: null } });
    if (changed.count === 1) await appendEventTx(tx, runId, "execution_outcome_unknown", { reason: "cancellation_not_confirmed" });
  });
}

async function failRun(runId: string, leaseToken: string, errorCode: string): Promise<boolean> {
  const changed = await prisma.$transaction(async (tx) => {
    const result = await tx.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: "running", cancelRequestedAt: null }, data: { status: "failed", errorCode, endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null } });
    if (result.count !== 1) return 0;
    await tx.agentToolInvocation.updateMany({ where: { runId, status: "started" }, data: { status: "failed", errorCode, endedAt: new Date() } });
    await appendEventTx(tx, runId, "failed", { errorCode });
    return result.count;
  });
  if (changed === 1) await closeRuntimeBilling(runId, "failed");
  return changed === 1;
}

async function failPreStart(runId: string, leaseToken: string, errorCode: string) {
  const current = await prisma.agentRun.findFirst({ where: { id: runId }, select: { workerLeaseToken: true, cancelRequestedAt: true, status: true } });
  if (current?.workerLeaseToken !== leaseToken) return false;
  if (current.cancelRequestedAt || current.status === "cancelling") return finalizeCancelled(runId, leaseToken);
  return failRun(runId, leaseToken, errorCode);
}

export async function runAgentWorker(options: WorkerOptions = {}) {
  const pollMs = Math.max(250, options.pollMs ?? 1000);
  do {
    const worked = await workOneAgentRun();
    if (options.once) return worked;
    if (!worked) await new Promise<void>((resolve) => {
      const finish = () => { clearTimeout(timer); options.signal?.removeEventListener("abort", finish); resolve(); };
      const timer = setTimeout(finish, pollMs);
      options.signal?.addEventListener("abort", finish, { once: true });
      if (options.signal?.aborted) finish();
    });
  } while (!options.signal?.aborted);
  return false;
}
