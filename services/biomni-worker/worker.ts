import { sealPrestartFailure, withLiveReceiptLease } from "@/lib/agent/runtime/runtime-prestart-failure-close";
import { assertRunNotClosing } from "@/lib/agent/runtime/a1-closing-seal-schema";
import { waitForA1Execution } from "@/lib/agent/runtime/a1-execution-monitor";
import { renewA1WorkerLease } from "@/lib/agent/runtime/a1-worker-heartbeat";
import { prepareProductionA1Dispatch } from "@/lib/agent/runtime/a1-dispatch-authority";
import { markRuntimeStarted, assertStartedRecovery } from "@/lib/agent/runtime/runtime-execution-provenance";
import { closeGrantSql } from "@/lib/agent/runtime/runtime-billing-close-guard";
import { createHash, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { appendRunEvent, digest } from "@/lib/agent/runtime/store";
import { hashRunSpec, type RunSpec } from "@/lib/agent/runtime/run-spec";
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
import { assertRuntimeFunded, reconcileRuntimeBilling } from "@/lib/agent/runtime/billing";
import { attemptTerminalBillingClose } from "@/lib/agent/runtime/terminal-billing";
import { recordModelCloseAfterTerminal } from "@/lib/agent/runtime/a1-model-close";
import { approveStagedInputsOrThrow, hasStagedInputs, parseStagedInputs, stageApprovedInputs, StagedInputError, type StagedInputsSnapshot } from "@/lib/agent/runtime/input-staging";
import { verifyA1ModelPolicy } from "@/lib/agent/runtime/a1-model-policy";
import { assertRegistrationNotRevoked, consumeReceipt, loadRegistrationKeys, loadStoredReceipt, readApprovedRegistrationRouting, readRegistrationEvidence, readRegistrationRevocation, receiptKeyId, REGISTRATION_REFUSAL_CODE, registrationFailureReason, registrationSecret, selectRegistrationKey, verifyRegistrationReceipt, withFrozenRouting, type PlatformConfigReader, type ReceiptTable } from "@/lib/agent/runtime/a1-model-registration";
import { collectScientificOutputs, safeScientificReceiptIdentity, scientificDataPolicyEnabled, scientificWireRequestDigest, type ScientificWireExtras } from "./scientific-data-adapter";
import { publishRunArtifacts, type RunArtifactForPublish } from "@/lib/agent/runtime/artifact-publish";
import { inferFailureStage } from "@/lib/agent/error-registry";
import { buildManifest, type ManifestArtifact, type ManifestInput, type RunManifestV1 } from "@/lib/runs/manifest";

const LEASE_MS = 60_000;
const UNKNOWN_RECONCILE_BATCH = 3;

export type WorkerOptions = { pollMs?: number; once?: boolean; signal?: AbortSignal };

class LeaseLostError extends Error {}
class CancellationRequestedError extends Error {}

/** Claim one approved run. Expired executions are quarantined, never replayed. */

/** The run's input identity, rebuilt from the snapshot sealed into revision 1. */
function runSpecFromSnapshot(snapshot: Record<string, unknown>, projectId: string): RunSpec | null {
  const { specId, pipelineId, params, cpus, memMb, timeSec, sampleCount } = snapshot;
  if (typeof specId !== "string" || typeof pipelineId !== "string") return null;
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  if (typeof cpus !== "number" || typeof memMb !== "number" || typeof timeSec !== "number") return null;
  return {
    specId, projectId, pipelineId, params: params as Record<string, unknown>, cpus, memMb, timeSec,
    ...(typeof sampleCount === "number" ? { sampleCount } : {}),
  };
}

/**
 * Whether the run's approved hash still describes its inputs.
 *
 * A recomputation that disagrees is not automatically fatal: approval freezes
 * the hash in `approval_evidence`, and the row/snapshot may have been
 * normalised after that write. Only that frozen value can vouch for the run.
 */
async function sealedHashMatches(runId: string, inputHash: string, recomputed: string): Promise<boolean> {
  if (recomputed === inputHash) return true;
  const evidence = await prisma.agentRunEvent.findFirst({ where: { runId, type: "approval_evidence" }, orderBy: { seq: "desc" }, select: { payloadJson: true } });
  let frozenHash: string | null = null;
  try { frozenHash = evidence ? (JSON.parse(evidence.payloadJson) as { inputHash?: string }).inputHash ?? null : null; } catch { frozenHash = null; }
  return frozenHash === inputHash;
}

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
  let scientificDispatchPersisted = false;
  let heartbeatBusy=false,heartbeatStopped=false;
  let heartbeatPending:Promise<void>|undefined;
  const heartbeat = setInterval(() => {
    if(heartbeatStopped||heartbeatBusy||controller.signal.aborted)return;
    heartbeatBusy=true;
    heartbeatPending=heartbeatRun(candidate.id,leaseToken,controller,(plan.params as Record<string,unknown>|undefined)?.execution==="a1")
      .catch(()=>controller.abort()).finally(()=>{heartbeatBusy=false;});
  },15_000);
  try {
    // The sealed revision is the approved contract: rebuild the spec from it and
    // re-hash, because there is no plan row to compare against.
    const spec = runSpecFromSnapshot(plan, candidate.projectId);
    if (!spec) throw new Error("approved_plan_invalid");
    // A file that disappeared since approval fails the recomputation; only the
    // hash frozen by the approval transaction can still vouch for this run.
    const recomputed = await hashRunSpec(spec).catch(() => "");
    if (!await sealedHashMatches(candidate.id, candidate.inputHash, recomputed)) throw new Error("approved_plan_hash_mismatch");
    const params = plan.params && typeof plan.params === "object" ? plan.params as Record<string, unknown> : {};
    const effectiveToolName = typeof plan.biomniTool === "string" ? plan.biomniTool
      : typeof params.biomniTool === "string" ? params.biomniTool : "";
    const a1Remote = params.execution !== "reviewed-upstream-tool" && !effectiveToolName;
    // Only the authenticated online claim commits A1 started provenance.
    if (!a1Remote) await prisma.$transaction(tx => markRuntimeStarted(closeGrantSql(tx),candidate.id,leaseToken,Date.now()));
    if (params.execution === "a1") {
      const modelApproval = await prisma.agentModelApproval.findUnique({ where: { runId: candidate.id } });
      verifyA1ModelPolicy(modelApproval, { runId: candidate.id, revisionId: revision.id, revision: revision.revision, userId: candidate.userId, projectId: candidate.projectId, inputHash: candidate.inputHash });
      // A verified frozen policy is not yet a registration. Dispatch needs a
      // broker receipt bound to this run, revision and policy, and that receipt
      // must still be unrevoked; missing evidence keeps the run blocked. Every
      // refusal still exposes ONE outward code, but the specific cause is
      // recorded in the run event trail so an operator can repair the
      // deployment without the gate widening for any caller.
      try {
        const policyHash = modelApproval?.policyHash;
        if (!policyHash) throw new Error("a1_model_registration_policy_hash_missing");
        const revocation = readRegistrationRevocation();
        const secret = registrationSecret();
        if (!secret) throw new Error("a1_model_registration_secret_missing");
        if (!revocation) throw new Error("a1_model_registration_revocation_unavailable");
        const config = (prisma as unknown as { platformConfig?: PlatformConfigReader }).platformConfig;
        // Schema-2 receipts must restate the routing facts FROZEN AT APPROVAL.
        // Read them from the run's approval_evidence snapshot: a config row
        // re-read at dispatch time is mutable, and the receipt may not vouch
        // for its own routing. v1 receipts ignore the extra fields.
        const approvalEvidence = await prisma.agentRunEvent.findFirst({
          where: { runId: candidate.id, type: "approval_evidence" },
          orderBy: { seq: "desc" }, select: { payloadJson: true },
        });
        const routing = approvalEvidence ? readApprovedRegistrationRouting(approvalEvidence.payloadJson) : null;
        const binding = withFrozenRouting({ runId: candidate.id, revisionId: revision.id, policyHash }, routing);
        // A stored receipt is the authority once the table exists: one row per
        // run, claimed under this worker's lease, so a replayed or concurrent
        // dispatch cannot run twice and an abandoned claim stays reclaimable.
        // The environment receipt remains the fallback for deployments that
        // have not migrated the table yet.
        const receiptTable = (prisma as unknown as { agentModelRegistrationReceipt?: ReceiptTable }).agentModelRegistrationReceipt;
        // Serialize the final local receipt CAS with run closure. Network
        // revocation checks happen outside this transaction; a later dispatch
        // must independently check the same fence before issuing any permit.
        const withReceiptFence = <T>(action: (tx: Prisma.TransactionClient) => Promise<T>) => prisma.$transaction(async tx => {
          return withLiveReceiptLease(closeGrantSql(tx), candidate.id, leaseToken,
            () => assertRunNotClosing(closeGrantSql(tx), candidate.id), () => action(tx));
        });
        const guardedReceiptTable: ReceiptTable | undefined = receiptTable ? {
          findFirst: args => receiptTable.findFirst(args),
          updateMany: args => withReceiptFence(async tx => {
            const table = (tx as unknown as { agentModelRegistrationReceipt?: ReceiptTable }).agentModelRegistrationReceipt;
            if (!table) throw new Error("receipt_table_unavailable");
            return table.updateMany(args);
          }),
        } : undefined;
        const keys = await loadRegistrationKeys(config);
        const stored = await loadStoredReceipt(guardedReceiptTable, binding);
        if (stored) {
          // Schema 2 names its signing key; an unknown or retired id refuses
          // instead of falling back to the single configured secret.
          const signingSecret = selectRegistrationKey(keys, receiptKeyId(stored.receiptToken), secret);
          if (!signingSecret) throw new Error("a1_model_registration_key_unavailable");
          const claim = await consumeReceipt(guardedReceiptTable, { binding, secret: signingSecret, revocation, workerLeaseToken: leaseToken });
          if (!claim.ok) throw new Error(claim.code);
        } else {
          const evidence = readRegistrationEvidence();
          if (!evidence) throw new Error("a1_model_registration_evidence_unavailable");
          const signingSecret = selectRegistrationKey(keys, receiptKeyId(evidence.receipt), secret);
          if (!signingSecret) throw new Error("a1_model_registration_key_unavailable");
          const payload = verifyRegistrationReceipt(evidence.receipt, binding, signingSecret);
          await assertRegistrationNotRevoked(payload, evidence);
          // Legacy env evidence is not a no-effect witness. The local check
          // only bars new dispatch after a committed run fence.
          await withReceiptFence(async () => undefined);
        }
      } catch (error) {
        const reason = registrationFailureReason(error);
        // Best-effort audit only: a failing event write must never turn a
        // refusal into a permit, nor mask the outward failure code.
        try { await appendRunEvent(candidate.id, "a1_registration_refused", { reason }); }
        catch { /* the refusal below is authoritative */ }
        console.error(`[a1-registration] run=${candidate.id} reason=${reason}`);
        throw new Error(REGISTRATION_REFUSAL_CODE);
      }
    }
    // Recompute from the frozen fields — not from the caller's request — so a
    // snapshot edited after approval cannot execute. The rebuilt spec is what the
    // input hash was derived from.
    const snapshotHash = await hashRunSpec(spec);
    if (snapshotHash !== candidate.inputHash) throw new Error("approved_snapshot_changed");
    verifyRuntimeSubmission(params, plan.submissionBundle);
    // WB5B: reconcile reference mounts against the approval evidence and
    // re-verify them server-side before any execution starts. A plan pinning
    // referenceBindings without a matching snapshot (or with a snapshot that
    // no longer matches the registry truth) fails closed here.
    const mountEvidence = (params.scientificDesign !== undefined || params.referenceBindings !== undefined ||
      (params.execution === "a1" && scientificDataPolicyEnabled()))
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
    const scientificDataSelected = params.execution === "a1" && scientificDataPolicyEnabled();
    // The reviewed in-process tool reads the owned upload itself through
    // readReviewedSequence(); staging is only required for the isolated
    // sandbox/RPC consumer. Do not stage bytes the in-process path refuses.
    const reviewedInProcess = params.execution === "reviewed-upstream-tool" &&
      process.env.BIOMNI_REVIEWED_SANDBOX_POLICY?.trim() !== "bwrap-cgroup-v2-deny-v1";
    if ((hasStagedInputs(params) && !reviewedInProcess) || scientificDataSelected) {
      stagedInputs = (await stageApprovedInputs({
        runId: candidate.id, ownerId: candidate.userId, projectId: candidate.projectId,
        inputHash: candidate.inputHash, revision: revision.revision, params,
      })).snapshot;
      if (scientificDataSelected) {
        const frozen = parseStagedInputs(evidencePayload.stagedInputs);
        if (!frozen || !sameStagedInputIdentity(frozen, stagedInputs)) throw new Error("scientific_input_snapshot_mismatch");
      }
      await withLease(candidate.id, leaseToken, async (tx) => {
        await appendEventTx(tx, candidate.id, "worker_observation", { adapter: "input-staging", state: "verified", inputs: stagedInputs!.inputs.map((entry) => ({ fileId: entry.fileId, name: entry.name, sha256: entry.sha256, sizeBytes: entry.sizeBytes })) });
      });
      const reviewedInlineSandbox = params.execution === "reviewed-upstream-tool" &&
        process.env.BIOMNI_REVIEWED_SANDBOX_POLICY?.trim() === "bwrap-cgroup-v2-deny-v1";
      approveStagedInputsOrThrow(stagedInputs, reviewedInlineSandbox ? "reviewed-inline-sandbox-v1" : scientificDataSelected ? "approved-scientific-vault-v1" : undefined);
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
      prepareA1Dispatch: requestDigest => prepareProductionA1Dispatch({runId:candidate.id,revisionId:revision.id,
        userId:candidate.userId,projectId:candidate.projectId},leaseToken,requestDigest),
      waitA1Completion: envelope => waitForA1Execution({binding:{runId:candidate.id,revisionId:revision.id,userId:candidate.userId,projectId:candidate.projectId},revision:revision.revision,nodeLeaseToken:leaseToken,envelope,signal:controller.signal}),
      ...(verifiedReferenceMounts ? { referenceMounts: verifiedReferenceMounts } : {}),
      ...(stagedInputs ? { stagedInputs } : {}),
      onEvent: async (type, payload) => {
        let dispatchPersistedInTx = false;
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
          if (type === "scientific_remote_dispatch") {
            const row = payload && typeof payload === "object" ? payload as Record<string, unknown> : {};
            const wireExtras = { stagedInputs: row.stagedInputs, inputReceipts: row.inputReceipts } as ScientificWireExtras;
            const approvedPlanDigest = approvedSnapshotDigest(
              { id: candidate.id, inputHash: candidate.inputHash },
              { revision: revision.revision, budgetJson: JSON.stringify(budget), planJson: JSON.stringify(plan) },
            );
            const expectedRequestDigest = scientificWireRequestDigest({ runId: candidate.id, inputHash: candidate.inputHash,
              revision: revision.revision, budget, plan, userId: candidate.userId, projectId: candidate.projectId,
              signal: controller.signal, onEvent: async () => undefined, stagedInputs }, wireExtras, computeRpcRequestDigest);
            if (!scientificDataSelected || row.schema !== 1 || row.runId !== candidate.id || row.inputHash !== candidate.inputHash ||
                row.revision !== revision.revision || row.approvedPlanDigest !== approvedPlanDigest || row.requestDigest !== expectedRequestDigest ||
                !Array.isArray(row.inputReceipts) || !row.stagedInputs || typeof row.stagedInputs !== "object") throw new Error("scientific_dispatch_receipt_invalid");
            const stagedContext = row.stagedInputs as Record<string, unknown>;
            if (Object.keys(stagedContext).length !== 6 || Object.keys(stagedContext).some((key) => !["runId", "revision", "inputHash", "ownerId", "projectId", "inputs"].includes(key)) ||
                stagedContext.runId !== candidate.id || stagedContext.revision !== revision.revision || stagedContext.inputHash !== candidate.inputHash ||
                stagedContext.ownerId !== candidate.userId || stagedContext.projectId !== candidate.projectId) throw new Error("scientific_dispatch_receipt_invalid");
            const receiptInputs = stagedContext.inputs;
            if (!Array.isArray(receiptInputs) || receiptInputs.length !== stagedInputs?.inputs.length ||
                receiptInputs.some((entry, index) => {
                  if (!entry || typeof entry !== "object") return true;
                  const item = entry as Record<string, unknown>;
                  const expected = stagedInputs!.inputs[index];
                  if (Object.keys(item).length !== 9 || Object.keys(item).some((key) => !["runId", "revision", "inputHash", "ownerId", "projectId", "fileId", "name", "sha256", "sizeBytes"].includes(key))) return true;
                  return item.runId !== candidate.id || item.revision !== revision.revision || item.inputHash !== candidate.inputHash ||
                    item.ownerId !== candidate.userId || item.projectId !== candidate.projectId || item.fileId !== expected.fileId ||
                    item.name !== expected.name || item.sha256 !== expected.sha256 || item.sizeBytes !== expected.sizeBytes;
                }) || row.inputReceipts.length !== stagedInputs?.inputs.length || row.inputReceipts.some((entry, index) =>
                  !safeScientificReceiptIdentity(entry) || entry.fileId !== stagedInputs!.inputs[index].fileId)) throw new Error("scientific_dispatch_receipt_invalid");
            await appendEventTx(tx, candidate.id, type, {
              schema: 1, runId: candidate.id, inputHash: candidate.inputHash, revision: revision.revision,
              approvedPlanDigest, requestDigest: expectedRequestDigest, stagedInputs: row.stagedInputs, inputReceipts: row.inputReceipts,
            });
            dispatchPersistedInTx = true;
            return;
          }
          await appendEventTx(tx, candidate.id, type, payload);
        });
        if (dispatchPersistedInTx) scientificDispatchPersisted = true;
      },
    });

    // This adapter returns only after the sole fixed-function child closes.
    fixedProcessClosed = params.execution === "reviewed-upstream-tool";
    await verifyResultArtifacts(candidate.id, result);
    const finalized = await finalizeExecution(candidate.id, leaseToken, candidate.userId, candidate.projectId, result);
    if (finalized === "lost") return false;
    // The terminal transaction is already committed: publishing into the results
    // dock happens outside it, so a publish failure can never roll back a run.
    if (finalized === "completed") {
      await publishArtifactsAfterFinalize({
        runId: candidate.id, userId: candidate.userId, projectId: candidate.projectId,
        conversationId: candidate.conversationId, artifacts: result.artifacts,
      });
    }
    await attemptTerminalBillingClose(candidate.id, finalized === "completed" ? "completed" : "cancelled");
    // Ledger closure is observational: it must never change the terminal state
    // already written above.
    await recordModelCloseAfterTerminal(candidate.id, finalized === "completed" ? "completed" : "cancelled");
    return true;
  } catch (error) {
    const current = await prisma.agentRun.findFirst({ where: { id: candidate.id }, select: { cancelRequestedAt: true, status: true, workerLeaseToken: true } });
    console.error(`[agent-worker] execution error run=${candidate.id.slice(0, 8)} code=${error instanceof Error ? error.message : String(error)}`);
    // A stale worker must have no authority over events, invocations, artifacts, or funds.
    if (current?.workerLeaseToken !== leaseToken) return false;
    if (!executionStarted && error instanceof StagedInputError && error.code === "input_staging_adapter_unavailable") {
      try {
        return await fencePrestartStagingFailure(candidate.id, candidate.userId, candidate.projectId, leaseToken, error.code);
      } catch {
        // An unconfirmed fence never creates refund evidence or releases funds.
        await markExecutionUnknown(candidate.id, leaseToken, "prestart_fence_unconfirmed");
        return true;
      }
    }
    const knownPreExecutionFailure = isConfirmedPreExecutionFailure(error) &&
      !(error instanceof Error && error.message === "scientific_input_upload_failed" && scientificDispatchPersisted);
    if (current.cancelRequestedAt || current.status === "cancelling") {
      if (executionStarted && !fixedProcessClosed && !(error instanceof ReviewedExecutionStopped) && !knownPreExecutionFailure) {
        await markExecutionUnknown(candidate.id, leaseToken);
        return true;
      }
      return finalizeCancelled(candidate.id, leaseToken);
    }
    if (executionStarted && error instanceof Error && error.message === "a1_execution_outcome_unknown") {
      await markExecutionUnknown(candidate.id, leaseToken);
      return true;
    }
    if (executionStarted && error instanceof Error && error.message === "scientific_input_upload_failed" && scientificDispatchPersisted) {
      await markExecutionUnknown(candidate.id, leaseToken);
      return true;
    }
    const code = error instanceof StagedInputError ? error.code
      : error instanceof Error ? error.message.slice(0, 120) : "worker_execution_failed";
    if (error instanceof LeaseLostError || error instanceof CancellationRequestedError) return false;
    return failRun(candidate.id, leaseToken, code);
  } finally {
    heartbeatStopped=true;
    clearInterval(heartbeat);
    await heartbeatPending;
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
  runId: string; inputHash: string; revision: number; budget: unknown; plan: unknown; wireExtras?: Record<string, unknown>;
}): string {
  const clean = { runId: snapshot.runId, inputHash: snapshot.inputHash, revision: snapshot.revision, budget: snapshot.budget, plan: snapshot.plan, ...(snapshot.wireExtras ?? {}) };
  return createHash("sha256").update(pythonCanonicalJson(clean), "utf8").digest("hex");
}

function approvedSnapshotDigest(run: { id: string; inputHash: string }, revision: { revision: number; budgetJson: string; planJson: string }): string {
  return computeRpcRequestDigest({
    runId: run.id, inputHash: run.inputHash, revision: revision.revision,
    budget: JSON.parse(revision.budgetJson), plan: JSON.parse(revision.planJson),
  });
}

function sameStagedInputIdentity(left: StagedInputsSnapshot, right: StagedInputsSnapshot): boolean {
  if (left.schema !== right.schema || left.runId !== right.runId || left.ownerId !== right.ownerId ||
      left.projectId !== right.projectId || left.inputHash !== right.inputHash || left.revision !== right.revision ||
      left.inputs.length !== right.inputs.length) return false;
  return left.inputs.every((item, index) => {
    const actual = right.inputs[index];
    return item.fileId === actual.fileId && item.name === actual.name && item.sha256.toLowerCase() === actual.sha256 &&
      item.sizeBytes === actual.sizeBytes && item.isolation === actual.isolation;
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

async function prepareScientificRecovery(input: {
  run: { id: string; inputHash: string; userId: string; projectId: string };
  revision: { revision: number; planJson: string; budgetJson: string };
  plan: Record<string, unknown>;
}) {
  const { run, revision, plan } = input;
  if (!scientificDataPolicyEnabled()) return null;
  const dispatchEvents = await prisma.agentRunEvent.findMany({ where: { runId: run.id, type: "scientific_remote_dispatch" }, orderBy: { seq: "asc" }, take: 2 });
  const approvalEvent = await prisma.agentRunEvent.findFirst({ where: { runId: run.id, type: "approval_evidence" }, orderBy: { seq: "desc" } });
  if (dispatchEvents.length !== 1 || !approvalEvent) return null;
  let receipt: Record<string, unknown>;
  let evidence: Record<string, unknown>;
  let budget: { cpuSeconds: number; memoryMb: number; maxToolCalls: number };
  try {
    receipt = JSON.parse(dispatchEvents[0].payloadJson) as Record<string, unknown>;
    evidence = JSON.parse(approvalEvent.payloadJson) as Record<string, unknown>;
    budget = JSON.parse(revision.budgetJson);
  } catch { return null; }
  const frozen = parseStagedInputs(evidence.stagedInputs);
  const extras = { stagedInputs: receipt.stagedInputs, inputReceipts: receipt.inputReceipts } as ScientificWireExtras;
  if (!frozen || !receipt.stagedInputs || typeof receipt.stagedInputs !== "object" || !Array.isArray(receipt.inputReceipts) ||
      !Number.isSafeInteger(budget.cpuSeconds) || !Number.isSafeInteger(budget.memoryMb) || !Number.isSafeInteger(budget.maxToolCalls) ||
      receipt.schema !== 1 || receipt.runId !== run.id || receipt.inputHash !== run.inputHash || receipt.revision !== revision.revision ||
      receipt.approvedPlanDigest !== approvedSnapshotDigest(run, revision) || typeof receipt.requestDigest !== "string" || !/^[a-f0-9]{64}$/.test(receipt.requestDigest)) return null;
  const params = plan.params && typeof plan.params === "object" ? plan.params as Record<string, unknown> : {};
  if (params.execution !== "a1" || !sameStagedContext(frozen, { runId: run.id, inputHash: run.inputHash, revision: revision.revision, ownerId: run.userId, projectId: run.projectId })) return null;
  const approved: Parameters<typeof stageApprovedInputs>[0] = {
    runId: run.id, inputHash: run.inputHash, revision: revision.revision, ownerId: run.userId, projectId: run.projectId, params,
  };
  let fresh: StagedInputsSnapshot;
  try { fresh = (await stageApprovedInputs(approved)).snapshot; } catch { return null; }
  if (!sameStagedInputIdentity(frozen, fresh)) return null;
  const identities = (extras.stagedInputs as ScientificWireExtras["stagedInputs"] | undefined)?.inputs;
  if (!identities || identities.length !== fresh.inputs.length || extras.inputReceipts.length !== fresh.inputs.length) return null;
  for (let index = 0; index < fresh.inputs.length; index += 1) {
    const file = fresh.inputs[index];
    const identity = identities[index];
    const remoteReceipt = extras.inputReceipts[index];
    if (!identity || identity.runId !== run.id || identity.revision !== revision.revision || identity.inputHash !== run.inputHash ||
        identity.ownerId !== run.userId || identity.projectId !== run.projectId || identity.fileId !== file.fileId ||
        identity.name !== file.name || identity.sha256 !== file.sha256 || identity.sizeBytes !== file.sizeBytes ||
        !safeScientificReceiptIdentity(remoteReceipt) || remoteReceipt.fileId !== file.fileId) return null;
  }
  const signal = new AbortController().signal;
  const approvedExecution = { runId: run.id, inputHash: run.inputHash, revision: revision.revision, budget, plan,
    userId: run.userId, projectId: run.projectId, signal, onEvent: async () => undefined, stagedInputs: frozen };
  const actualWireDigest = scientificWireRequestDigest(approvedExecution, extras, computeRpcRequestDigest);
  if (actualWireDigest !== receipt.requestDigest) return null;
  return { approved: approvedExecution, extras, actualWireDigest };
}

function sameStagedContext(snapshot: StagedInputsSnapshot, expected: { runId: string; inputHash: string; revision: number; ownerId: string; projectId: string }) {
  return snapshot.runId === expected.runId && snapshot.inputHash === expected.inputHash && snapshot.revision === expected.revision &&
    snapshot.ownerId === expected.ownerId && snapshot.projectId === expected.projectId;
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
      // Unknown recovery has no lease: require a previously committed started marker.
      await prisma.$transaction(tx => assertStartedRecovery(closeGrantSql(tx),run.id));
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
      let scientificRecovery: Awaited<ReturnType<typeof prepareScientificRecovery>> = null;
      if (params.execution === "reviewed-upstream-tool") {
        if (process.env.BIOMNI_REVIEWED_SANDBOX_POLICY?.trim() !== "bwrap-cgroup-v2-deny-v1") continue;
        const events = await prisma.agentRunEvent.findMany({ where: { runId: run.id, type: "reviewed_remote_dispatch" }, orderBy: { seq: "asc" }, take: 2 });
        if (events.length !== 1) continue;
        let rawReceipt: unknown;
        try { rawReceipt = JSON.parse(events[0].payloadJson); } catch { continue; }
        const receipt = parseReviewedDispatchReceipt(rawReceipt);
        if (!receipt || receipt.approvedPlanDigest !== expectedDigest) continue;
        reviewedRecovery = await prepareReviewedRecovery({ run, revision, plan: approvedPlan, receipt });
        if (!reviewedRecovery) continue;
      }
      if (params.execution === "a1" && scientificDataPolicyEnabled()) {
        scientificRecovery = await prepareScientificRecovery({ run, revision, plan: approvedPlan });
        if (!scientificRecovery) continue;
      }
      const remote = await getApprovedRunStatus({ runId: run.id, revision: revision.revision,
        protocol: params.execution === "reviewed-upstream-tool" ? "reviewed-v1" : "authorized-v2" });
      const expectedRemoteDigest = reviewedRecovery?.actualWireDigest ?? scientificRecovery?.actualWireDigest ?? expectedDigest;
      if (!remote || remote.runId !== run.id || remote.revision !== revision.revision || remote.requestDigest !== expectedRemoteDigest) continue;
      let outcome = terminalRemoteOutcome(remote, run.startedAt, {
        reviewedSandbox: Boolean(reviewedRecovery), scientificData: Boolean(scientificRecovery), locallyCancelled: Boolean(run.cancelRequestedAt),
      });
      if (scientificRecovery && outcome?.status === "completed") {
        try {
          const artifacts = await collectScientificOutputs(scientificRecovery.approved, outcome.result.artifacts ?? [], process.env.BIOMNI_A1_WORKER_URL!.trim(), process.env.BIOMNI_A1_WORKER_TOKEN!.trim());
          outcome = { ...outcome, result: { text: outcome.result.text, artifacts } };
        } catch { continue; }
      }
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
        if (outcome.status === "completed") {
          await publishArtifactsAfterFinalize({
            runId: run.id, userId: run.userId, projectId: run.projectId,
            conversationId: run.conversationId, artifacts: outcome.result.artifacts,
          });
        }
        await attemptTerminalBillingClose(run.id, outcome.status);
        await recordModelCloseAfterTerminal(run.id, outcome.status);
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

export function terminalRemoteOutcome(remote: RemoteExecutionStatus, startedAt: Date | null, options: {
  reviewedSandbox?: boolean; scientificData?: boolean; locallyCancelled?: boolean;
} = {}): RecoveredOutcome | null {
  const reviewedSandbox = options.reviewedSandbox === true;
  const scientificData = options.scientificData === true;
  const locallyCancelled = options.locallyCancelled === true;
  if (!["completed", "failed", "cancelled", "cancellation_retention_expired"].includes(remote.status) || !remote.endedAt || !startedAt) return null;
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
  // A scoped, authenticated controller failure can close the compute bill
  // only after independent whole-tree cleanup. Provider spend remains in its
  // separate audit/reservation; this is not proof of zero model cost.
  if (scientificData && remote.cleanupVerified === true && remote.status === "failed" && remote.errorCode === "sandbox_controller_failed") {
    return { status: "failed", errorCode: remote.errorCode, endedAt };
  }
  // A cancelled RPC row is terminal only if this control plane recorded the
  // corresponding user cancellation. A remote status alone cannot cancel or
  // refund a locally running approved job.
  if ((reviewedSandbox || scientificData) && remote.cleanupVerified === true && locallyCancelled && remote.status === "cancelled" && remote.errorCode === "execution_cancelled") {
    return { status: "cancelled", errorCode: "execution_cancelled", endedAt };
  }
  // A tombstone past its retention window still refuses the run at claim time,
  // so it is a terminal refusal rather than an unknown outcome. It needs the
  // same local cancel request and cleanup proof as a live cancellation, and the
  // retired code stays on the run so the ledger records why the veto outlived
  // its window. Without this the only evidence that could ever settle the run
  // would expire with the tombstone and it would stay unknown for good.
  if ((reviewedSandbox || scientificData) && remote.cleanupVerified === true && locallyCancelled &&
    remote.status === "cancellation_retention_expired" && remote.errorCode === "cancellation_retention_expired") {
    return { status: "cancelled", errorCode: "cancellation_retention_expired", endedAt };
  }
  return null;
}

async function finalizeRecoveredExecution(run: {
  id: string; userId: string; projectId: string; updatedAt: Date;
}, outcome: RecoveredOutcome): Promise<boolean> {
  if (outcome.status === "completed") await verifyResultArtifacts(run.id, outcome.result);
  const engineVersion = (await prisma.agentRun.findFirst({ where: { id: run.id }, select: { engineVersion: true } }))?.engineVersion ?? "";
  const manifestJson = outcome.status === "completed" ? await runManifestJson(run.id, engineVersion, outcome.result) : "";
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
        ...(outcome.status === "failed" ? { failureStage: inferFailureStage(outcome.errorCode) ?? "" } : {}),
        ...(manifestJson ? { manifestJson } : {}),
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

/**
 * The run's inputs as a manifest records them (W4): identity from the committed
 * `input-staging` observation, shape from `ProjectFile.profileJson` — the same
 * profile the drive shows. An input whose shape was never profiled is left out
 * instead of being recorded with a guessed row/column count.
 */
async function manifestInputsForRun(runId: string): Promise<ManifestInput[]> {
  const events = await prisma.agentRunEvent.findMany({
    where: { runId, type: "worker_observation" },
    orderBy: { seq: "desc" },
    take: 12,
    select: { payloadJson: true },
  });
  for (const event of events) {
    let payload: { adapter?: unknown; state?: unknown; inputs?: unknown };
    try { payload = JSON.parse(event.payloadJson) as typeof payload; } catch { continue; }
    if (payload.adapter !== "input-staging" || payload.state !== "verified" || !Array.isArray(payload.inputs)) continue;
    const staged = payload.inputs
      .map((entry) => entry as { fileId?: unknown; name?: unknown; sha256?: unknown })
      .filter((entry) => typeof entry.fileId === "string" && typeof entry.name === "string" && typeof entry.sha256 === "string");
    if (!staged.length) return [];
    const files = await prisma.projectFile.findMany({
      where: { id: { in: staged.map((entry) => entry.fileId as string) } },
      select: { id: true, name: true, sha256: true, profileJson: true },
    });
    const byId = new Map(files.map((file) => [file.id, file]));
    const inputs: ManifestInput[] = [];
    for (const entry of staged) {
      const file = byId.get(entry.fileId as string);
      if (!file) continue;
      let profile: { rows?: unknown; cols?: unknown } | null = null;
      try { profile = file.profileJson ? JSON.parse(file.profileJson) as { rows?: unknown; cols?: unknown } : null; } catch { profile = null; }
      const rows = Number(profile?.rows);
      const cols = Number(profile?.cols);
      if (!Number.isSafeInteger(rows) || rows < 0 || !Number.isSafeInteger(cols) || cols < 1) continue;
      inputs.push({
        name: file.name,
        sha256: String(entry.sha256),
        rows,
        cols,
        profile: { rows, cols },
      });
    }
    return inputs;
  }
  return [];
}

/**
 * Serialize the run manifest for `AgentRun.manifestJson`. Returns "" when there
 * is nothing to record, so the column keeps its `"{}"` default instead of
 * storing a manifest that would fail its own structure check.
 */
async function runManifestJson(
  runId: string,
  engineVersion: string,
  result: { text?: string; artifacts?: ExecutionResult["artifacts"] },
): Promise<string> {
  try {
    const inputs = await manifestInputsForRun(runId);
    const artifacts: ManifestArtifact[] = (result.artifacts ?? []).map((artifact) => ({
      name: artifact.name,
      sha256: artifact.sha256,
      bytes: Number(artifact.sizeBytes ?? 0),
      ...(artifact.mediaType ? { mediaType: artifact.mediaType } : {}),
    }));
    if (!inputs.length && !artifacts.length) return "";
    const manifest: RunManifestV1 = buildManifest({
      engine: { name: "biomni", version: engineVersion || "unknown" },
      inputs,
      artifacts,
      narrativeText: result.text ?? "",
    });
    return JSON.stringify(manifest);
  } catch {
    return "";
  }
}

/**
 * Publish the run's artifacts into the results dock, after the terminal
 * transaction has committed. Best effort by design: the compute already
 * succeeded, so a publish failure is an event (`artifact_publish_failed`), never
 * a failed run. The `/republish` route re-runs exactly this.
 */
async function publishArtifactsAfterFinalize(input: {
  runId: string;
  userId: string;
  projectId: string;
  conversationId?: string | null;
  artifacts?: ExecutionResult["artifacts"];
}): Promise<void> {
  const artifacts: RunArtifactForPublish[] = (input.artifacts ?? []).map((artifact) => ({
    name: artifact.name,
    uri: artifact.uri,
    mediaType: artifact.mediaType,
    sizeBytes: artifact.sizeBytes,
    sha256: artifact.sha256,
  }));
  if (!artifacts.length) return;
  try {
    const outcome = await publishRunArtifacts({
      runId: input.runId,
      userId: input.userId,
      projectId: input.projectId,
      conversationId: input.conversationId,
      artifacts,
    });
    if (outcome.failed.length) {
      await appendRunEvent(input.runId, "artifact_publish_failed", {
        failed: outcome.failed,
        published: outcome.published.length,
        skipped: outcome.skipped.length,
      });
    } else if (outcome.published.length) {
      await appendRunEvent(input.runId, "artifact_published", {
        published: outcome.published,
        skipped: outcome.skipped.length,
      });
    }
  } catch (error) {
    // The event itself must not take the worker down; the run is already terminal.
    await appendRunEvent(input.runId, "artifact_publish_failed", {
      failed: [{ name: "*", code: error instanceof Error ? error.message.slice(0, 120) : "artifact_publish_failed" }],
    }).catch(() => undefined);
  }
}

function isConfirmedPreExecutionFailure(error: unknown) {
  return error instanceof Error && (isRpcPreExecutionFailureCode(error.message) ||
    ["a1_adapter_unconfigured", "a1_adapter_requires_https", "tool_not_runnable_in_process", "scientific_input_upload_failed"].includes(error.message));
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

async function heartbeatRun(runId: string, leaseToken: string, controller: AbortController, a1=false) {
  if(controller.signal.aborted)return;
  if(a1){if(!await renewA1WorkerLease(runId,leaseToken).catch(()=>false))controller.abort();return;}
  const result = await prisma.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: "running", cancelRequestedAt: null }, data: { workerLeaseUntil: new Date(Date.now() + LEASE_MS) } }).catch(() => ({ count: 0 }));
  if (!result.count) controller.abort();
}

async function finalizeExecution(runId: string, leaseToken: string, userId: string, projectId: string, result: { text: string; artifacts?: Array<{ name: string; uri: string; mediaType?: string; sizeBytes?: number; sha256: string; metadata?: unknown }> }): Promise<"completed" | "cancelled" | "lost"> {
  const engineVersion = (await prisma.agentRun.findFirst({ where: { id: runId }, select: { engineVersion: true } }))?.engineVersion ?? "";
  const manifestJson = await runManifestJson(runId, engineVersion, result);
  return prisma.$transaction(async (tx) => {
    const current = await tx.agentRun.findFirst({ where: { id: runId }, select: { workerLeaseToken: true, status: true, cancelRequestedAt: true } });
    if (current?.workerLeaseToken !== leaseToken) return "lost";
    const cancelled = Boolean(current.cancelRequestedAt) || current.status === "cancelling";
    const status = cancelled ? "cancelled" : "completed";
    const changed = await tx.agentRun.updateMany({
      where: { id: runId, workerLeaseToken: leaseToken, status: current.status, ...(cancelled ? {} : { cancelRequestedAt: null }) },
      data: {
        status,
        endedAt: new Date(),
        workerLeaseToken: null,
        workerLeaseUntil: null,
        ...(cancelled || !manifestJson ? {} : { manifestJson }),
      },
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
  if (changed === 1) await attemptTerminalBillingClose(runId, "cancelled");
  if (changed === 1) await recordModelCloseAfterTerminal(runId, "cancelled");
  return changed === 1;
}

async function markExecutionUnknown(runId: string, leaseToken: string, reason = "cancellation_not_confirmed") {
  await prisma.$transaction(async (tx) => {
    const changed = await tx.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: { in: ["running", "cancelling"] } }, data: { status: "execution_unknown", errorCode: "execution_outcome_unknown", workerLeaseToken: null, workerLeaseUntil: null } });
    if (changed.count === 1) await appendEventTx(tx, runId, "execution_outcome_unknown", { reason });
  });
}

async function fencePrestartStagingFailure(runId:string,userId:string,projectId:string,leaseToken:string,errorCode:string):Promise<boolean> {
  const fenceId=createHash("sha256").update("runtime-prestart-fence-v1\0").update(runId).update("\0").update(leaseToken).digest("hex");
  return prisma.$transaction(async tx => {
    const fence=await sealPrestartFailure(closeGrantSql(tx),{runId,userId,projectId,workerLeaseToken:leaseToken,fenceId});
    const current=await tx.agentRun.findFirst({where:{id:runId,workerLeaseToken:leaseToken},select:{status:true,cancelRequestedAt:true}});
    if(!current)throw new Error("prestart_lease_lost");
    const cancelled=current.status==="cancelling" || current.cancelRequestedAt!==null;
    const status=fence.hadUnresolvedExecution?"execution_unknown":cancelled?"cancelled":"failed";
    const resultCode=fence.hadUnresolvedExecution?"execution_outcome_unknown":cancelled?"cancelled":errorCode;
    const changed=await tx.agentRun.updateMany({where:{id:runId,workerLeaseToken:leaseToken,status:{in:["running","cancelling"]}},data:{status,errorCode:resultCode,failureStage:status==="failed"?(inferFailureStage(resultCode)??""):null,endedAt:fence.hadUnresolvedExecution?null:new Date(),workerLeaseToken:null,workerLeaseUntil:null}});
    if(changed.count!==1)throw new Error("prestart_terminal_race");
    await appendEventTx(tx,runId,fence.hadUnresolvedExecution?"execution_outcome_unknown":status,{errorCode:resultCode});
    await appendEventTx(tx,runId,"billing_close_pending",{reason:"close_evidence_missing",retry:"terminal_billing_reconciler",fenceId:fence.fenceId});
    // This local fence is not no-effect proof. No close/settle/refund here.
    return true;
  });
}

async function failRun(runId: string, leaseToken: string, errorCode: string): Promise<boolean> {
  const changed = await prisma.$transaction(async (tx) => {
    const result = await tx.agentRun.updateMany({ where: { id: runId, workerLeaseToken: leaseToken, status: "running", cancelRequestedAt: null }, data: { status: "failed", errorCode, failureStage: inferFailureStage(errorCode) ?? "", endedAt: new Date(), workerLeaseToken: null, workerLeaseUntil: null } });
    if (result.count !== 1) return 0;
    await tx.agentToolInvocation.updateMany({ where: { runId, status: "started" }, data: { status: "failed", errorCode, endedAt: new Date() } });
    await appendEventTx(tx, runId, "failed", { errorCode });
    return result.count;
  });
  if (changed === 1) await attemptTerminalBillingClose(runId, "failed");
  if (changed === 1) await recordModelCloseAfterTerminal(runId, "failed");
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
