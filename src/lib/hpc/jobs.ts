import { copyFile, mkdir, readdir, readFile, writeFile } from "fs/promises";
import { genomeBases, resolveGenome } from "@/lib/genomes/reference";
import { planReferenceField } from "@/lib/plan/species";
import { writeGenomeBundle } from "@/lib/genomes/stage";
import { platformRevision } from "@/lib/plan/platform-revision";
import { createHash } from "crypto";
import { join, sep } from "path";
import { prisma } from "@/lib/db";
import { closeJobBill, freezeForPlanConfirm } from "@/lib/billing/plan-confirm-freeze";
import { recordSubscriptionUsage, getActiveProSubscription, PRO_HPC_PRIORITY, setJobPriority } from "@/lib/billing/pro-subscription";
import { tickWatchdog } from "@/lib/billing/watchdog";
import { closeOrganizationUsage, reserveOrganizationUsage } from "@/lib/organizations/usage";
import { preflightReferenceBindings } from "@/lib/references/registry";
import { assertLegacyHpcDoesNotSubmitNextflow } from "@/lib/references/nextflow/hpc-gate";
import { getAdapter } from "@/lib/hpc/adapter";
import { resolveApproveAdapter } from "@/lib/hpc/approve-adapter";
import type { AdapterName } from "@/lib/hpc/types";
import { productionClusterBlocker, productionOffHostCompute } from "@/lib/hpc/prod-offhost";
import { persistAdapterSnapshot } from "@/lib/hpc/persist";
import {
  ACTIVE_JOB_STATUSES,
  InputBindingError,
  MissingInputError,
  RunningJobCapError,
  maxRunningPerUser,
  maxRunningTotal,
} from "@/lib/hpc/limits";
import { allowlistedQueue, defaultYhQueue } from "@/lib/hpc/his";
import { effectiveThreads, planHaplotypeCalling } from "@/lib/hpc/parallelism";
import { TianheEmptyArtifactsError, tianheEmptyArtifactPollLimit } from "@/lib/hpc/tianhe";
import { isFastqFilename, jobWorkDir, stageFileName, writeBlob } from "@/lib/files";
import { newId } from "@/lib/ids";
import { nanoid } from "nanoid";
import { biogeniusPlan, type BiogeniusChainStep } from "@/lib/biogenius/client";
import { BIOGENIUS_DEMO_TEMPLATE_ID, biogeniusDemoChainSteps } from "@/lib/biogenius/demo-plan";
import { advanceBiogeniusOrchestration } from "@/lib/hpc/orchestration";
import {
  assertCanConfirm,
  assertCanSubmit,
  initialWorkflowStage,
  isAgentDryRun,
  parseWorkflowMeta,
  serializeWorkflowMeta,
  shortPathCompletedStage,
  usesStepOrchestration,
  type WorkflowMeta,
} from "@/lib/workflow/stages";
import { coreHourFen, estimateFrozenFen } from "@/lib/money";
import {
  assertPipelineSubmittable,
  assertPlanRouteEvidence,
  getPipeline,
  pipelineCapabilityStatus,
  pipelineEvidenceKind,
  pipelinePriceFen,
  pipelineRequiresFastqReads,
  pipelineRuntimePin,
  requiredOutputsFor,
} from "@/lib/pipelines/catalog";
import { assertExternalDepsConfigured, externalDepsOfSku } from "@/lib/pipelines/external-deps";
import { runBulkRnaseqLocal } from "@/lib/pipelines/bulk-rnaseq";
import { runBulkRnaseqFastqLocal } from "@/lib/pipelines/bulk-rnaseq-fastq";
import { stageServerRunnerDemo } from "@/lib/pipelines/real/demo";
import { executeRealRunner, userFacingAdapterError } from "@/lib/pipelines/real/framework";
import { hasRealRunner } from "@/lib/pipelines/real/registry";
import { runPipelineStub } from "@/lib/pipelines/stub";
import { gpuWeightRefusal } from "@/lib/pipelines/real/gpu-weights";
import { runPlotIsolated } from "@/lib/plot/isolated";
import {
  analysisInputFromPlan,
  analysisSeed,
  figureTaskParams,
  publishAnalysisCode,
  writeAnalysisBundle,
} from "@/lib/plan/analysis-script";
import { stageObjectToFile } from "@/lib/object-store";
import { hubHierarchyParams } from "@/lib/pipelines/hub-hierarchy";
import { toPlanSteps, withRun } from "@/lib/agent/plan-steps";
import { createRun } from "@/lib/agent/orchestrator";
import { appendExecutionLedger, type CheckReport } from "@/lib/hpc/execution-ledger";
import { choosePlacement } from "@/lib/hpc/placement";
import { recordRecoveryEvent } from "@/lib/hpc/recovery";
import { buildDataContract } from "@/lib/data/profile";
import { bindingHintFromParams, selectAutoBoundFiles } from "@/lib/uploads/project-files";
import {
  collapseByStageName,
  healAnalysisPlan,
  STALE_INPUT_BINDING_CODE,
  STALE_INPUT_CLEARED_MESSAGE,
  writeBindingParams,
} from "@/lib/plan/input-binding";

/**
 * Map a staged input manifest onto the { uri, sizeBytes } shape choosePlacement
 * consumes. `uri` must carry the *resolved location* of the input: staging
 * records the real path in `stagedPath`, and registered dataset objects keep
 * their source URI there (e.g. "hpc:///data/counts.tsv"), which is what lets
 * data-local placement trigger.
 *
 * `source` is only the provenance enum (project_file | dataset_object | demo)
 * and is never empty, so reading it first would mask every stagedPath.
 */
export function placementInputsFromManifest(
  inputManifest: { stagedPath?: unknown; source?: unknown; sizeBytes?: unknown }[],
): { uri: string; sizeBytes: bigint }[] {
  return inputManifest.map((entry) => ({
    uri: String(entry.stagedPath || entry.source || ""),
    sizeBytes: safeManifestSize(entry.sizeBytes),
  }));
}

/**
 * Where the yhbatch command digest is kept for PROVENANCE.json. It must stay
 * outside out/: Tianhe stage-out deletes out/ before downloading the cluster copy.
 */
export function commandDigestPath(workDir: string) {
  return join(workDir, ".command-digest");
}

export async function ensureProject(userId: string, name = "默认项目") {
  const existing = await prisma.project.findFirst({ where: { userId }, orderBy: { createdAt: "asc" } });
  if (existing) return existing;
  return prisma.project.create({ data: { userId, name } });
}

/** Filesystem GPU/weight gate. Catalog's copy is client-safe and does not stat paths. */
function assertGpuWeightGate(id: string): void {
  const refusal = gpuWeightRefusal(id);
  if (refusal) throw new Error(refusal);
}

export async function createDraftPlan(input: {
  userId: string;
  projectId: string;
  pipelineId: string;
  params?: Record<string, unknown>;
  sampleCount?: number;
  cpus?: number;
  memMb?: number;
  timeSec?: number;
  /** Optional route provenance (BioMaster selected_route_id parity). */
  routeSource?: string;
  /** Owning chat thread, so the sidebar can list the task that produced this plan. */
  conversationId?: string;
  /** User message, so a named file or job id can be bound even when it is old. */
  message?: string;
}) {
  const params: Record<string, unknown> = {
    ...hubHierarchyParams(input.pipelineId, input.params),
    ...(input.params || {}),
    // Persist route evidence so a plan always records which route selected it.
    selectedRouteId: input.pipelineId,
    selectedRouteSource: input.routeSource || "catalog",
  };
  // Auto-bind the project's own uploads (数据区) so approving a draft never
  // dies on MissingInputError when the user already dropped matching files.
  // The lookup is filtered by kind/extension across the whole project (the cap
  // comes after that filter). Plot Agent keeps one table and prefers the newest
  // DEG-like file over intermediate outputs such as results/analysis_steps.tsv.
  // A filename or job id in the user message binds that file. Explicit selection
  // and the demo-data flag always take precedence. Ids from another project are
  // never stored.
  const hasExplicitInputs =
    Array.isArray(params.inputFileIds) ||
    Array.isArray(params.datasetObjectIds) ||
    params.useDemoData === true;
  if (Array.isArray(params.inputFileIds)) {
    const ids = params.inputFileIds.map(String).filter(Boolean);
    const owned = ids.length
      ? await prisma.projectFile.findMany({ where: { id: { in: ids }, projectId: input.projectId } })
      : [];
    const byId = new Map(owned.map((file) => [file.id, file]));
    const ordered = ids.flatMap((id) => {
      const file = byId.get(id);
      return file && file.projectId === input.projectId ? [file] : [];
    });
    writeBindingParams(params, collapseByStageName(ordered, input.pipelineId).kept);
  }
  if (Array.isArray(params.datasetObjectIds)) {
    const ids = params.datasetObjectIds.map(String).filter(Boolean);
    const owned = ids.length
      ? await prisma.datasetObject.findMany({
          where: { id: { in: ids }, dataset: { projectId: input.projectId, userId: input.userId } },
        })
      : [];
    const keep = new Set(owned.map((object) => object.id));
    const next = ids.filter((id) => keep.has(id));
    if (next.length) params.datasetObjectIds = next;
    else delete params.datasetObjectIds;
  }
  if (!hasExplicitInputs) {
    const bindable = await selectAutoBoundFiles({
      projectId: input.projectId,
      pipelineId: input.pipelineId,
      hint: bindingHintFromParams(input.message, params),
    });
    writeBindingParams(params, bindable);
  }
  const project = await prisma.project.findUnique({
    where: { id: input.projectId },
    select: { name: true, species: true, genomeBuild: true },
  });
  const namedFiles = await prisma.projectFile.findMany({
    where: { projectId: input.projectId },
    select: { name: true },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  const genome = resolveGenome({
    species: params.species || project?.species,
    genomeBuild: params.genomeBuild || project?.genomeBuild,
    speciesSource: params.speciesSource || (!params.species && project?.species ? "project" : undefined),
    projectName: project?.name,
    fileNames: namedFiles.map((file) => file.name),
    pipelineId: input.pipelineId,
  });
  params.species = genome.species;
  params.genomeBuild = genome.build;
  params.genomeSource = genome.source;
  if (project && !project.species) {
    await prisma.project.update({
      where: { id: input.projectId },
      data: { species: genome.species, genomeBuild: genome.build },
    });
  }
  assertGpuWeightGate(input.pipelineId);
  const pipe = assertPipelineSubmittable(input.pipelineId, params);
  // BioMaster parity: a plan must carry resolvable route evidence.
  assertPlanRouteEvidence(input.pipelineId, params);
  const sampleCount = input.sampleCount ?? pipe.defaultSamples ?? 1;
  // The plan, the bill and the node request must agree, so the thread count is
  // brought to the efficient ceiling here and not only at submit time.
  const cpus = effectiveThreads(input.cpus ?? pipe.defaultCpus, defaultYhQueue());
  // Germline calling is the one step that spreads over nodes. The platform decides how many here,
  // from the assembly size and the free submit slots, and hands the count to the cluster, so the
  // plan, the bill and the node request describe the same job.
  if (pipe.id === "wgs-v1" || pipe.id === "wes-v1") {
    const bases = genomeBases(genome.species, genome.build);
    if (bases) {
      const plan = planHaplotypeCalling({
        genomeBases: bases,
        contigs: genome.species === "human" ? 24 : genome.species === "ecoli" ? 1 : 20,
        queue: defaultYhQueue(),
        cpus,
        // Every platform job runs under one cluster account, so the QOS limit of 20 submitted jobs
        // is shared by all users: count the platform's active jobs, not just this user's.
        reservedJobs: await prisma.job.count({ where: { status: { in: [...ACTIVE_JOB_STATUSES] } } }),
        hasCaptureBed: namedFiles.some((file) => /\.bed(\.gz)?$/i.test(file.name)),
      });
      params.scatter = {
        nodes: plan.nodes,
        shardsPerNode: plan.shardsPerNode,
        singleNodeSec: Math.round(plan.singleNodeSec),
        nodeEfficiency: Number(plan.nodeEfficiency.toFixed(3)),
        reason: plan.reason,
      };
    }
  }
  const memMb = input.memMb ?? pipe.defaultMemMb;
  const timeSec = input.timeSec ?? pipe.defaultTimeSec;
  const estimateFen = estimateFrozenFen({
    pipelinePriceFen: pipelinePriceFen(pipe.id, sampleCount, timeSec),
    cpus,
    timeSec,
    tokenEstimateFen: 15,
  });
  return prisma.analysisPlan.create({
    data: {
      userId: input.userId,
      projectId: input.projectId,
      pipelineId: pipe.id,
      species: genome.species,
      genomeBuild: genome.build,
      conversationId: input.conversationId || null,
      status: "draft",
      paramsJson: JSON.stringify(params),
      cpus,
      memMb,
      timeSec,
      sampleCount,
      estimateFen,
      workflowStage: initialWorkflowStage(),
    },
  });
}

/** Cancelled and failed jobs must never be replayed as the result of approve. */
async function existingJobForPlan(planId: string, userId: string) {
  return prisma.job.findFirst({
    where: { planId, userId, status: { notIn: ["cancelled", "failed"] } },
    orderBy: { createdAt: "desc" },
  });
}

/**
 * Give a freshly drafted plan BioMaster-style step contracts and a run state.
 *
 * BioGenius plans used to carry only human step labels, so "how far along is
 * this run" was unfalsifiable and nothing could gate it. This writes into the
 * plan's own `paramsJson`, so no schema change is needed:
 *
 *   - `stepContracts` — each step's objective, expected outputs, and
 *     machine-evaluable acceptance criteria;
 *   - `runState` — the intake → plan → execute → debug → check state machine
 *     that refuses to advance a step whose acceptance criteria are not met.
 *
 * Best-effort by design: a plan without a run is still draftable and
 * submittable, so a failure here must never block drafting.
 */
export async function attachPlanRun(planId: string, labels: string[]) {
  if (!labels.length) return null;
  const plan = await prisma.analysisPlan.findUnique({ where: { id: planId } });
  if (!plan) return null;
  let params: Record<string, unknown> = {};
  try {
    params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  } catch {
    params = {};
  }
  const stepContracts = toPlanSteps(labels);
  const run = createRun({ runId: `run_${planId}`, steps: stepContracts });
  await prisma.analysisPlan.update({
    where: { id: planId },
    data: { paramsJson: JSON.stringify(withRun({ ...params, stepContracts }, run)) },
  });
  return run;
}

async function revertPlanToDraft(
  planId: string,
  workflowStage = "plan",
  fromStatuses: readonly string[] = ["confirming"],
) {
  const plan = await prisma.analysisPlan.findUnique({ where: { id: planId } });
  let locked = false;
  if (plan?.paramsJson) {
    try {
      const params = JSON.parse(plan.paramsJson) as { planLocked?: boolean; lockedSummary?: unknown };
      locked = params.planLocked === true || Boolean(params.lockedSummary);
    } catch {
      locked = false;
    }
  }
  const stage =
    locked && plan?.workflowStage === "revise_draft"
      ? "revise_draft"
      : locked
        ? "plan"
        : workflowStage;
  await prisma.analysisPlan.updateMany({
    where: { id: planId, status: { in: [...fromStatuses] } },
    data: { status: locked ? "locked" : "draft", workflowStage: stage },
  });
}

/**
 * A confirm that is still `confirming` this long after the claim, with no
 * scheduler id, was interrupted (process restart) rather than merely slow.
 * Live Tianhe submits can sit without an external id for a while; don't
 * refund those out from under an in-flight approve.
 */
export const INTERRUPTED_CONFIRM_MS = 5 * 60 * 1000;

/**
 * Crash recovery for plans left in `confirming`.
 *
 * - cancelled / failed job: revert to the approvable locked (or draft) state
 *   and release any freeze the dead job still holds.
 * - no job, or a job that never received a scheduler id, past the timeout:
 *   same — the confirm died after the claim (and possibly after the freeze).
 * - scheduler id already stored: the submit landed and only the plan flip
 *   was lost. Mark the plan confirmed and keep the freeze.
 */
export async function recoverStuckConfirmations(opts?: { planId?: string; now?: number }) {
  const now = opts?.now ?? Date.now();
  const plans = await prisma.analysisPlan.findMany({
    where: { status: "confirming", ...(opts?.planId ? { id: opts.planId } : {}) },
    select: { id: true, updatedAt: true },
  });
  let recovered = 0;
  for (const plan of plans) {
    if (await recoverConfirmingPlan(plan.id, plan.updatedAt, now)) recovered += 1;
  }
  return recovered;
}

async function recoverConfirmingPlan(planId: string, updatedAt: Date, now: number): Promise<boolean> {
  const jobs = await prisma.job.findMany({
    where: { planId },
    orderBy: { createdAt: "desc" },
    include: { bill: true, plan: true },
  });
  // Generic confirmation recovery cannot prove runtime execution has stopped.
  // Check every sibling, including old terminal jobs, before any mutation.
  const { runtimeWatchdogIntent, runtimeWatchdogDatabase } = await import("@/lib/billing/runtime-watchdog");
  for (const job of jobs) {
    try {
      if (await runtimeWatchdogIntent(runtimeWatchdogDatabase(prisma), job.id, false) !== "ordinary") return false;
    } catch { return false; }
  }
  const ageMs = now - updatedAt.getTime();
  const live = jobs.find((job) =>
    ["queued", "planning", "orchestrating", "running", "staging_out", "needs_review"].includes(job.status),
  );
  // Newest submitted job wins: a cancelled sibling must not refund work the
  // scheduler already accepted.
  if (live?.externalId) {
    if (ageMs < 30_000) return false;
    const healed = await prisma.analysisPlan.updateMany({
      where: { id: planId, status: "confirming" },
      data: { status: "confirmed", workflowStage: "execute" },
    });
    return healed.count === 1;
  }

  const deadJobs = jobs.filter((job) => job.status === "cancelled" || job.status === "failed");
  const stale = ageMs >= INTERRUPTED_CONFIRM_MS;
  if (live && !stale) return false;
  if (!live && deadJobs.length === 0 && !stale) return false;

  if (live) {
    await prisma.job.update({
      where: { id: live.id },
      data: { status: "failed", endedAt: new Date(), error: "确认中断，未提交到超算" },
    });
    live.status = "failed";
    live.endedAt = live.endedAt ?? new Date();
  }
  for (const job of jobs) {
    if ((job.status === "failed" || job.status === "cancelled") && !job.endedAt) {
      await prisma.job.update({
        where: { id: job.id },
        data: { endedAt: new Date() },
      });
    }
    if (job.bill?.status !== "running") continue;
    if (job.startedAt) {
      await finalizeTerminalJob(job);
    } else {
      await closeJobBill({
        billId: job.bill.id,
        jobId: job.id,
        workflowMetaJson: job.workflowMetaJson,
        actualFen: 0,
        note: "确认中断，已解冻",
        mode: "settle",
      });
    }
  }
  await revertPlanToDraft(planId);
  return true;
}

/** Close running bills on jobs that are already terminal. Idempotent. */
export async function finalizeOpenTerminalBills(jobId?: string) {
  const jobs = await prisma.job.findMany({
    where: {
      ...(jobId ? { id: jobId } : {}),
      status: { in: ["failed", "cancelled", "completed", "paused_forfeit"] },
      bill: { is: { status: "running" } },
    },
    include: { bill: true, plan: true },
    take: jobId ? 1 : 25,
    orderBy: { updatedAt: "asc" },
  });
  for (const job of jobs) {
    try {
      await finalizeTerminalJob(job);
    } catch (error) {
      console.error("[finalize] terminal bill close failed", job.id, error);
    }
  }
  return jobs.length;
}

/**
 * Confirm failed before the adapter accepted the job. Release the freeze and
 * mark the row failed so a retry can create a fresh job. A job that already
 * has a scheduler id is left alone — its freeze belongs to live work.
 */
async function abandonUnsubmittedJob(jobId: string, request?: Request) {
  const job = await prisma.job.findUnique({ where: { id: jobId }, include: { bill: true } });
  if (!job) return false;
  if (job.externalId && job.status !== "failed" && job.status !== "cancelled") return false;
  if (job.bill?.status === "running") {
    await closeJobBill({
      billId: job.bill.id,
      jobId,
      workflowMetaJson: job.workflowMetaJson,
      actualFen: 0,
      note: "确认失败，已解冻",
      request,
    });
  }
  if (parseWorkflowMeta(job.workflowMetaJson).organizationId) await closeOrganizationUsage(jobId, job.bill?.actualFen ?? 0);
  if (job.status === "queued" || job.status === "running" || job.status === "staging_out") {
    await prisma.job.update({
      where: { id: jobId },
      data: { status: "failed", endedAt: new Date(), error: job.error || "确认失败" },
    });
  }
  return true;
}

/**
 * Package the customer code. Tianhe results are SHA-verified on retrieval, so
 * the local re-run must not touch out/ for those jobs.
 */
async function publishJobCode(adapter: string, workDir: string) {
  if (adapter === "tianhe-yh" || adapter === "hpc-agent") {
    await publishAnalysisCode(workDir, { executor: "tianhe", platformRevision: await platformRevision() });
    return;
  }
  await publishAnalysisCode(workDir);
}

/** Write the customer-readable analysis program before the adapter sees the job. */
async function attachAnalysisBundle(
  workDir: string,
  plan: { id: string; pipelineId: string; sampleCount: number; estimateFen: number },
  params: Record<string, unknown>,
) {
  const bundle = await writeAnalysisBundle(
    workDir,
    analysisInputFromPlan({
      id: plan.id,
      pipelineId: plan.pipelineId,
      sampleCount: plan.sampleCount,
      estimateFen: plan.estimateFen,
      paramsJson: JSON.stringify(params),
    }),
  );
  params.analysisScript = "code/analysis.py";
  params.analysisSeed = bundle.seed;
}

export async function confirmAndSubmit(
  planId: string,
  userId: string,
  opts?: {
    useDemoData?: boolean;
    conversationId?: string;
    billingRequest?: Request;
    /** Replace stored file ids before healing. Cross-project ids are dropped. */
    inputFileIds?: string[];
  },
) {
  let plan = await prisma.analysisPlan.findFirst({ where: { id: planId, userId } });
  if (!plan) throw new Error("计划不存在");

  if (plan.status === "confirming") {
    await recoverStuckConfirmations({ planId: plan.id });
    plan = await prisma.analysisPlan.findFirst({ where: { id: planId, userId } });
    if (!plan) throw new Error("计划不存在");
  }

  if (plan.status === "confirmed" || plan.status === "confirming") {
    const existing = await existingJobForPlan(plan.id, userId);
    if (existing) return existing;
    // In-flight claim with no live job yet (the row has not been inserted).
    if (plan.status === "confirming") throw new Error("计划正在提交，请稍后刷新");
    const dead = await prisma.job.findFirst({
      where: { planId: plan.id, userId },
      orderBy: { createdAt: "desc" },
    });
    // A job that actually started and then failed is not re-approved in place.
    // Cancel, and failure before start, both return the plan to an approvable lock.
    if (dead?.status === "failed" && dead.startedAt) {
      throw new Error("任务已失败。请重新起草后再批准。");
    }
    await revertPlanToDraft(plan.id, "plan", ["confirmed"]);
    plan = await prisma.analysisPlan.findFirst({ where: { id: planId, userId } });
    if (!plan) throw new Error("计划不存在");
  }

  const planStage = (plan.workflowStage || "plan") as import("@/lib/workflow/stages").WorkflowStage;
  assertCanConfirm(plan.status, planStage);

  // Heal while the plan is still draft/locked. Confirm used to reject the
  // whole submit when any stored id was missing, including when demo data was
  // selected and when indexOutputs had recreated the same output path.
  let current = plan;
  if (opts?.inputFileIds && (plan.status === "draft" || plan.status === "locked")) {
    let rebound: Record<string, unknown> = {};
    try {
      rebound = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
    } catch {
      rebound = {};
    }
    rebound.inputFileIds = opts.inputFileIds;
    delete rebound.inputBindings;
    current = await prisma.analysisPlan.update({
      where: { id: plan.id },
      data: { paramsJson: JSON.stringify(rebound) },
    });
  }
  const healed = await healAnalysisPlan(current);

  const claimed = await prisma.analysisPlan.updateMany({
    where: { id: planId, userId, status: { in: ["draft", "locked"] } },
    data: { status: "confirming", workflowStage: "confirm" },
  });
  if (claimed.count === 0) {
    const existing = await existingJobForPlan(planId, userId);
    if (existing) return existing;
    const fresh = await prisma.analysisPlan.findFirst({ where: { id: planId, userId } });
    if (fresh?.status === "confirming") {
      const ageMs = Date.now() - fresh.updatedAt.getTime();
      if (ageMs < 30_000) throw new Error("计划正在提交，请稍后刷新");
      await revertPlanToDraft(planId);
      throw new Error("上次提交中断，请重试");
    }
    throw new Error("计划无法提交");
  }

  const planParams: Record<string, unknown> = {
    ...(JSON.parse(healed.plan.paramsJson || "{}") as Record<string, unknown>),
    ...(opts?.useDemoData ? { useDemoData: true } : {}),
  };
  const chainSteps = Array.isArray(planParams.chainSteps)
    ? (planParams.chainSteps as BiogeniusChainStep[])
    : null;
  try {
    assertLegacyHpcDoesNotSubmitNextflow(planParams);
    const references = await preflightReferenceBindings({
      bindings: planParams.referenceBindings,
      ownerScope: { ownerId: userId, projectId: plan.projectId },
    });
    if (references.bindings.length) {
      // Legacy runners do not yet consume immutable resource mount contracts.
      // Never validate a resource and then silently run with an unrelated index.
      throw new InputBindingError("当前流程尚未支持固定版本参考库挂载，未提交计算。请使用已验证的参考配置。");
    }
    if (planParams.organizationId !== undefined && (typeof planParams.organizationId !== "string" || !planParams.organizationId)) {
      throw new InputBindingError("organizationId 必须为已授权组织标识");
    }
    assertGpuWeightGate(plan.pipelineId);
    assertPipelineSubmittable(plan.pipelineId, planParams);
    if (!opts?.useDemoData) {
      const chainSkuIds = chainSteps?.map((s) => String(s.sku)).filter(Boolean);
      assertExternalDepsConfigured(plan.pipelineId, externalDepsOfSku(plan.pipelineId), {
        chainSkuIds,
      });
    }
    const blocked = productionClusterBlocker(plan.pipelineId);
    if (blocked) throw new Error(blocked);
  } catch (e) {
    await revertPlanToDraft(plan.id);
    throw e;
  }
  const chainOrchestration = Boolean(chainSteps?.length && usesStepOrchestration(plan.pipelineId));
  let adapterName: AdapterName;
  try {
    adapterName = resolveApproveAdapter({
      pipelineId: plan.pipelineId,
      chainOrchestration,
    });
  } catch (e) {
    await revertPlanToDraft(plan.id);
    throw e;
  }
  const cap = maxRunningPerUser(adapterName);
  const running = await prisma.job.count({
    where: { userId, status: { in: [...ACTIVE_JOB_STATUSES] } },
  });
  if (running >= cap) {
    await revertPlanToDraft(plan.id);
    throw new RunningJobCapError(cap);
  }
  // Credits are frozen at submit time, so a fleet-wide flood is worse than a
  // single user's: cap the platform total on top of the per-user cap.
  const totalCap = maxRunningTotal();
  const totalRunning = await prisma.job.count({
    where: { status: { in: [...ACTIVE_JOB_STATUSES] } },
  });
  if (totalRunning >= totalCap) {
    await revertPlanToDraft(plan.id);
    throw new RunningJobCapError(totalCap, "platform");
  }

  const jobId = newId("job");
  const workDir = jobWorkDir(userId, plan.projectId, jobId);
  const confirmToken = nanoid(24);
  const orchestration = usesStepOrchestration(plan.pipelineId) || chainOrchestration;
  const workflowMeta: WorkflowMeta = {
    confirmToken,
    organizationId: typeof planParams.organizationId === "string" ? planParams.organizationId : undefined,
    orchestration,
    capabilityStatus: pipelineCapabilityStatus(plan.pipelineId),
    evidenceKind: pipelineEvidenceKind(plan.pipelineId),
    falseCompletionGuard: "blocked",
    chainTemplateId: typeof planParams.chainTemplateId === "string" ? planParams.chainTemplateId : undefined,
    totalSteps:
      plan.pipelineId === "biogenius-v1" || chainOrchestration
        ? chainSteps?.length ??
          (Array.isArray((planParams.plan as { plan?: unknown[] })?.plan)
            ? ((planParams.plan as { plan?: unknown[] }).plan?.length ?? undefined)
            : undefined)
        : 1,
  };
  try {
    await mkdir(join(workDir, "in"), { recursive: true });
    await mkdir(join(workDir, "out"), { recursive: true });
    let inputManifest;
    try {
      inputManifest = await stageInputs(userId, plan.projectId, workDir, plan.pipelineId, planParams, {
        allowExternalPaths: adapterName === "hpc-agent",
      });
    } catch (e) {
      if (e instanceof MissingInputError && healed.dropped > 0) {
        throw new InputBindingError(STALE_INPUT_CLEARED_MESSAGE, STALE_INPUT_BINDING_CODE);
      }
      throw e;
    }
    planParams.inputManifest = inputManifest;
    const placement = choosePlacement(placementInputsFromManifest(inputManifest), {
      preferredQueue: typeof planParams.queue === "string" ? planParams.queue : undefined,
    });
    planParams.placement = placement;
    const dataContract = buildDataContract(
      inputManifest
        .filter((entry) => ["counts", "metadata", "table"].includes(String(entry.kind)))
        .map((entry) => ({
          name: String(entry.name),
          declaredKind: String(entry.kind) as "counts" | "metadata" | "table",
          detectedKind: String(entry.kind) as "counts" | "metadata" | "table",
          kindChanged: false,
          rows: 1,
          cols: 1,
          headers: [],
          issues: [],
          summary: `${String(entry.name)} bound`,
        })),
      Object.fromEntries(inputManifest.map((entry) => [String(entry.name), String(entry.sha256 || "")])),
    );
    planParams.dataContract = dataContract;
    if (!opts?.useDemoData && dataContract.blockingIssues.length) {
      await revertPlanToDraft(plan.id);
      throw new InputBindingError(
        `数据合同未通过：${dataContract.blockingIssues.map((issue) => issue.message).join("；")}`,
      );
    }

    /**
     * Read-consuming pipelines: refuse BEFORE the job row and the credit freeze
     * exist when no mate-1 FASTQ actually landed in `in/`. The batch script only
     * notices this on the node ("no R1 FASTQ in in/") — by then the user has
     * waited on the queue and the credits are frozen.
     */
    // Dataset objects live on the cluster (hpc:///…): they are referenced, not
    // copied, so a local `in/` is legitimately empty for them.
    const hasRemoteInputs = inputManifest.some((entry) => entry.source === "dataset_object");
    if (pipelineRequiresFastqReads(plan.pipelineId) && !hasRemoteInputs) {
      const staged = await readdir(join(workDir, "in")).catch(() => [] as string[]);
      const hasR1 = staged.some((name) => isFastqFilename(name) && /[._-](r?1)(\.|$)/i.test(name));
      if (!hasR1) {
        await revertPlanToDraft(plan.id);
        const onlyR2 = staged.some((name) => isFastqFilename(name));
        throw new InputBindingError(
          onlyR2
            ? "缺少 R1（_1/_R1）读段：只上传了 R2 文件，配对 FASTQ 无法比对。请补齐 _1/_2 两个文件后重新批准。"
            : "未检测到 FASTQ 读段：该流程需要 _1/_2 配对的 FASTQ（.fastq/.fq/.gz）。请上传原始读段，或勾选「使用演示数据」后重新批准。",
        );
      }
    }

    const hpcPriority = (await getActiveProSubscription(userId)) ? PRO_HPC_PRIORITY : 0;
    await prisma.job.create({
      data: {
        id: jobId,
        userId,
        projectId: plan.projectId,
        planId: plan.id,
        pipelineId: plan.pipelineId,
        adapter: adapterName,
        status: "queued",
        workflowStage: "execute",
        workflowMetaJson: serializeWorkflowMeta(workflowMeta),
        cpus: plan.cpus,
        memMb: plan.memMb,
        timeSec: plan.timeSec,
      },
    });
    if (hpcPriority > 0) await setJobPriority(jobId, userId, hpcPriority);
    await appendExecutionLedger({
      jobId,
      phase: "submit",
      status: "queued",
      adapter: adapterName,
      inputManifest,
      placement,
      evidenceKind: workflowMeta.evidenceKind,
    });

    try {
      if (workflowMeta.organizationId) {
        await reserveOrganizationUsage({
          organizationId: workflowMeta.organizationId, userId, jobId,
          estimateFen: estimateFrozenFen({ pipelinePriceFen: pipelinePriceFen(plan.pipelineId, plan.sampleCount, plan.timeSec), cpus: plan.cpus, timeSec: plan.timeSec, tokenEstimateFen: 15 }),
          cpus: plan.cpus, memMb: plan.memMb,
        });
      }
      const frozen = await freezeForPlanConfirm(
        {
          userId,
          jobId,
          pipelinePriceFen: pipelinePriceFen(plan.pipelineId, plan.sampleCount, plan.timeSec),
          cpus: plan.cpus,
          timeSec: plan.timeSec,
          tokenEstimateFen: 15,
        },
        { request: opts?.billingRequest },
      );
      workflowMeta.billingAuthority = frozen.authority;
      workflowMeta.controlBilled = frozen.authority === "control";
      if (frozen.controlBillId) workflowMeta.controlBillId = frozen.controlBillId;
      await prisma.job.update({
        where: { id: jobId },
        data: { workflowMetaJson: serializeWorkflowMeta(workflowMeta) },
      });
    } catch (e) {
      await prisma.job.update({
        where: { id: jobId },
        data: { status: "failed", endedAt: new Date(), error: String(e instanceof Error ? e.message : e) },
      });
      await abandonUnsubmittedJob(jobId, opts?.billingRequest);
      await revertPlanToDraft(plan.id);
      throw e;
    }

    const adapter = getAdapter(adapterName);
    const pin = pipelineRuntimePin(getPipeline(plan.pipelineId));
    const queue = allowlistedQueue(
      typeof planParams.queue === "string" ? planParams.queue : undefined,
      // `pipelineRuntimePin` still emits the legacy `"normal"` default for SKUs
      // without an explicit `defaultQueue`; that partition does not exist on
      // ln2, so map it to the configured default here (same guard as
      // `buildYhbatchSpec`) instead of submitting `-p normal` and failing.
      pin.queue === "normal" ? defaultYhQueue() : pin.queue,
    );
    const stagedNames = await readdir(join(workDir, "in")).catch(() => [] as string[]);
    const projectRow = await prisma.project.findUnique({
      where: { id: plan.projectId },
      select: { name: true },
    });
    const genome = resolveGenome({
      // Params win. An empty species column on a legacy row falls through to paramsJson.
      species: planReferenceField(plan.species, planParams.species) || planParams.species,
      genomeBuild: planReferenceField(plan.genomeBuild, planParams.genomeBuild) || planParams.genomeBuild,
      speciesSource: planParams.speciesSource,
      projectName: projectRow?.name,
      fileNames: stagedNames,
      pipelineId: plan.pipelineId,
    });
    planParams.species = genome.species;
    planParams.genomeBuild = genome.build;
    planParams.genomeSource = genome.source;
    planParams.projectName = projectRow?.name || "";
    const method = String(planParams.method ?? planParams.tool ?? "").trim();
    const mode = String(planParams.mode ?? "").trim();
    const task = String(planParams.task ?? "").trim();
    await writeGenomeBundle(workDir, genome, plan.pipelineId, {
      ...(method ? { method } : {}),
      ...(mode ? { mode } : {}),
      ...(task ? { task } : {}),
      seed: analysisSeed(plan.id),
      figure: figureTaskParams(planParams),
    });
    await prisma.analysisPlan.update({
      where: { id: plan.id },
      data: { species: genome.species, genomeBuild: genome.build },
    });
    const params = { ...planParams };
    params.files = inputManifest.map((file) => `${file.stagedPath}: ${file.name} (${file.kind}, sha256=${file.sha256})`);
    if (plan.pipelineId === "biogenius-v1" || chainOrchestration) {
      const { readdir } = await import("fs/promises");
      try {
        const names = await readdir(join(workDir, "in"));
        params.files = [
          ...(Array.isArray(params.files) ? (params.files as string[]) : []),
          ...names.map((n) => `${join(workDir, "in", n)}: uploaded ${n}`),
        ];
      } catch {
        /* staged files optional */
      }
    }

    let submitted: { externalId: string };
    try {
      assertCanSubmit("confirming", "confirm");
      if (orchestration && (plan.pipelineId === "biogenius-v1" || chainOrchestration)) {
        const taskId = String(planParams.taskId || jobId.replace(/^job_/, "bm")).slice(0, 24);
        workflowMeta.taskId = taskId;
        const files = Array.isArray(params.files) ? (params.files as string[]) : [];
        // Always call gateway /plan before confirm/execute when this job has no prior taskId.
        // Catalog-drafted biogenius-v1 used to skip /plan and hit GET /jobs → "unknown task".
        if (!planParams.taskId) {
          const useDemo = opts?.useDemoData === true || planParams.useDemoData === true;
          let stepsForPlan = chainSteps?.length ? chainSteps : null;
          let templateId = String(planParams.chainTemplateId || "");
          if (!stepsForPlan?.length && useDemo) {
            stepsForPlan = biogeniusDemoChainSteps();
            templateId = templateId || BIOGENIUS_DEMO_TEMPLATE_ID;
          }
          const bm = await biogeniusPlan({
            goal: String(
              planParams.goal ||
                planParams.chainTemplateName ||
                (useDemo ? "BioAgent BioAgent demo (template PLAN, no LLM)" : "BioAgent analysis"),
            ),
            files,
            taskId,
            ...(stepsForPlan?.length
              ? { chainTemplateId: templateId, chainSteps: stepsForPlan }
              : {}),
          });
          params.taskId = bm.taskId;
          params.plan = bm.plan;
          if (stepsForPlan?.length) {
            params.chainSteps = stepsForPlan;
            params.chainTemplateId = templateId;
            workflowMeta.chainTemplateId = templateId;
          }
          workflowMeta.totalSteps = (bm.plan.plan || []).length || stepsForPlan?.length || 1;
        } else {
          workflowMeta.totalSteps = Array.isArray((planParams.plan as { plan?: unknown[] })?.plan)
            ? ((planParams.plan as { plan?: unknown[] }).plan?.length ?? 1)
            : chainSteps?.length ?? 1;
        }
        await attachAnalysisBundle(workDir, plan, params);
        await prisma.job.update({
          where: { id: jobId },
          data: { workflowMetaJson: serializeWorkflowMeta(workflowMeta), adapter: adapterName },
        });
        await prisma.analysisPlan.update({
          where: { id: plan.id },
          data: { paramsJson: JSON.stringify({ ...planParams, ...params }) },
        });
        await advanceBiogeniusOrchestration({
          jobId,
          userId,
          taskId: String(params.taskId || taskId),
          workDir,
          files,
          confirmToken,
        });
        submitted = { externalId: `biogenius-${String(params.taskId || taskId)}` };
      } else {
        await attachAnalysisBundle(workDir, plan, params);
        if (adapter.stageIn && adapterName === "tianhe-yh") {
          await adapter.stageIn({
            userId,
            jobId,
            projectId: plan.projectId,
            pipelineId: plan.pipelineId,
            workDir,
          });
        }
        submitted = await adapter.submit({
          jobId,
          pipelineId: plan.pipelineId,
          cpus: plan.cpus,
          memMb: plan.memMb,
          timeSec: plan.timeSec,
          workDir,
          params: { ...params, confirmToken },
          userId,
          projectId: plan.projectId,
          queue,
        });
        if (adapterName === "tianhe-yh" && "commandDigest" in submitted && submitted.commandDigest) {
          try {
            await writeFile(commandDigestPath(workDir), submitted.commandDigest as string, "utf8");
          } catch {
            // Non-critical metadata; do not block the submit.
          }
        }
      }
    } catch (e) {
      const job = await prisma.job.findUnique({ where: { id: jobId }, include: { bill: true } });
      if (job?.bill && job.bill.status === "running") {
        await closeJobBill({
          billId: job.bill.id,
          jobId,
          workflowMetaJson: job.workflowMetaJson,
          actualFen: 0,
          note: "适配器提交失败，已解冻",
          request: opts?.billingRequest,
        });
      }
      // stageInputs can fail before the job row exists (no files, demo unchecked).
      // Still revert the plan so the task-card 批准 can be retried.
      if (job) {
        await prisma.job.update({
          where: { id: jobId },
          data: {
            status: "failed",
            endedAt: new Date(),
            error: String(e instanceof Error ? e.message : e),
          },
        });
      }
      await abandonUnsubmittedJob(jobId, opts?.billingRequest);
      await revertPlanToDraft(plan.id);
      throw e;
    }

    const raced = await prisma.job.findUnique({ where: { id: jobId }, select: { status: true } });
    if (raced?.status === "cancelled" || raced?.status === "failed") {
      await revertPlanToDraft(plan.id, "plan", ["confirming"]);
      throw new Error(raced.status === "cancelled" ? "任务已取消" : "任务提交失败");
    }

    if (opts?.conversationId) {
      await prisma.conversation.updateMany({
        where: { id: opts.conversationId, userId },
        data: { jobId },
      });
    } else {
      const conv = await prisma.conversation.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } });
      if (conv) await prisma.conversation.update({ where: { id: conv.id }, data: { jobId } });
    }

    const agentPending = adapterName === "hpc-agent";
    // Persist the scheduler id before flipping the plan. A crash in between
    // then looks like "submitted but plan still confirming", which recovery
    // heals forward instead of refunding a job the cluster already accepted.
    const jobAfterSubmit = await prisma.job.update({
      where: { id: jobId },
      data: agentPending
        ? {
            externalId: submitted.externalId,
            status: "queued",
            workflowStage: "execute",
            adapterStatus: "queued",
          }
        : {
            externalId: submitted.externalId,
            status: "running",
            workflowStage: "execute",
            startedAt: new Date(),
            adapterStatus: "running",
          },
    });
    await prisma.analysisPlan.update({
      where: { id: plan.id },
      data: { status: "confirmed", workflowStage: "execute", paramsJson: JSON.stringify(params) },
    });
    await persistAdapterSnapshot({
      externalId: submitted.externalId,
      jobId,
      status: agentPending ? "queued" : "running",
      elapsedSec: 1,
    });
    return jobAfterSubmit;
  } catch (e) {
    try {
      const submitted = await prisma.job.findUnique({
        where: { id: jobId },
        select: { externalId: true, status: true },
      });
      const accepted =
        Boolean(submitted?.externalId) && submitted?.status !== "failed" && submitted?.status !== "cancelled";
      if (accepted) {
        // Adapter accepted the job and only the plan bookkeeping failed.
        // Keep the freeze; a retry must return this job, not open another.
        await prisma.analysisPlan.updateMany({
          where: { id: plan.id, status: "confirming" },
          data: { status: "confirmed", workflowStage: "execute" },
        });
      } else {
        await abandonUnsubmittedJob(jobId, opts?.billingRequest);
        await revertPlanToDraft(plan.id);
      }
    } catch (cleanupError) {
      console.error("[confirm] cleanup failed", plan.id, cleanupError);
    }
    throw e;
  }
}

function safeManifestSize(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return BigInt(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return BigInt(value);
  return BigInt(0);
}

type BoundInput = {
  id: string;
  name: string;
  kind: string;
  sizeBytes: string;
  sha256: string;
  stagedPath: string;
  source: "project_file" | "dataset_object" | "demo";
};

function selectedIds(params: Record<string, unknown>, key: "inputFileIds" | "datasetObjectIds") {
  const raw = params[key];
  if (!Array.isArray(raw)) return [];
  const ids = raw.map(String).filter(Boolean);
  if (new Set(ids).size !== ids.length) throw new InputBindingError(`${key} contains duplicate IDs`);
  return ids;
}

function sha256Buffer(buf: Buffer) {
  return createHash("sha256").update(buf).digest("hex");
}

async function stageInputs(
  userId: string,
  projectId: string,
  workDir: string,
  pipelineId: string,
  params: Record<string, unknown>,
  opts?: { allowExternalPaths?: boolean },
): Promise<BoundInput[]> {
  const useDemo = params.useDemoData === true;
  // Demo data is the input. Stale or colliding bindings must not block it.
  let selectedFileIds = useDemo ? [] : selectedIds(params, "inputFileIds");
  let selectedObjectIds = useDemo ? [] : selectedIds(params, "datasetObjectIds");
  if (!useDemo && selectedFileIds.length + selectedObjectIds.length === 0) {
    throw new MissingInputError();
  }
  let files = selectedFileIds.length
    ? await prisma.projectFile.findMany({ where: { id: { in: selectedFileIds }, projectId } })
    : [];
  if (!useDemo && files.length !== selectedFileIds.length) {
    if (!files.length && !selectedObjectIds.length) {
      throw new InputBindingError(STALE_INPUT_CLEARED_MESSAGE, STALE_INPUT_BINDING_CODE);
    }
    writeBindingParams(params, files);
    selectedFileIds = files.map((file) => file.id);
  }
  if (!useDemo && files.length > 1) {
    const collapsed = collapseByStageName(files, pipelineId);
    if (collapsed.removed.length) {
      files = collapsed.kept.filter((file) => stageFileName(file.kind, file.name, pipelineId));
      writeBindingParams(params, files);
      selectedFileIds = files.map((file) => file.id);
    }
  }
  const destIn = join(workDir, "in");
  const manifest: BoundInput[] = [];
  const targets = new Set<string>();
  for (const f of files) {
    const name = stageFileName(f.kind, f.name, pipelineId);
    if (!name) throw new InputBindingError(`unsupported selected input: ${f.name}`);
    if (targets.has(name)) {
      throw new InputBindingError(
        `多个输入文件都会写成 ${name}，无法同时使用。请只保留一个，或勾选「内置演示数据」后重新批准。`,
        "input_collision",
      );
    }
    const buf = await readFile(join(process.cwd(), "blobs", f.relPath));
    const sha256 = sha256Buffer(buf);
    if (f.sha256 && f.sha256 !== sha256) throw new InputBindingError(`sha256 mismatch for ${f.name}`);
    await writeFile(join(destIn, name), buf);
    targets.add(name);
    manifest.push({ id: f.id, name: f.name, kind: f.kind, sizeBytes: String(buf.length), sha256, stagedPath: join(destIn, name), source: "project_file" });
  }
  const objects = selectedObjectIds.length
    ? await prisma.datasetObject.findMany({ where: { id: { in: selectedObjectIds }, dataset: { projectId, userId }, status: { in: ["registered", "uploaded"] } } })
    : [];
  if (!useDemo && objects.length !== selectedObjectIds.length) {
    if (!objects.length && !files.length) {
      throw new InputBindingError(STALE_INPUT_CLEARED_MESSAGE, STALE_INPUT_BINDING_CODE);
    }
    params.datasetObjectIds = objects.map((object) => object.id);
  }
  for (const obj of objects) {
    if (pipelineId === "bulk-rnaseq-fastq-v1" && obj.kind !== "fastq" && !isFastqFilename(obj.name)) continue;
    const destName = stageFileName(obj.kind || "input", obj.name, pipelineId);
    if (!destName) throw new InputBindingError(`unsupported selected dataset object: ${obj.name}`);
    if (targets.has(destName)) throw new InputBindingError(`selected inputs collide at ${destName}`);
    if (opts?.allowExternalPaths && obj.uri.startsWith("hpc://")) {
      manifest.push({ id: obj.id, name: obj.name, kind: obj.kind, sizeBytes: obj.sizeBytes.toString(), sha256: obj.sha256, stagedPath: obj.uri, source: "dataset_object" });
      targets.add(destName);
      continue;
    }
    const size = await stageObjectToFile(obj.uri || obj.objectKey, join(destIn, destName));
    const buf = await readFile(join(destIn, destName));
    const sha256 = sha256Buffer(buf);
    if (obj.sha256 && obj.sha256 !== sha256) throw new InputBindingError(`sha256 mismatch for ${obj.name}`);
    manifest.push({ id: obj.id, name: obj.name, kind: obj.kind, sizeBytes: String(size), sha256, stagedPath: join(destIn, destName), source: "dataset_object" });
    targets.add(destName);
  }
  const minInputs = getPipeline(pipelineId).deliverySpec?.minInputs ?? 0;
  if (!useDemo && minInputs > 0 && manifest.length < minInputs) {
    throw new InputBindingError(`${pipelineId} 需要至少 ${minInputs} 个显式输入，实际绑定 ${manifest.length} 个`);
  }
  if (manifest.length) return manifest;
  if (!useDemo) throw new MissingInputError();
  const demoCounts = join(process.cwd(), "data/demo/counts.tsv");
  const demoMeta = join(process.cwd(), "data/demo/metadata.tsv");
  const biogeniusDemo = join(process.cwd(), "vendor/biogenius/data/demo-counts.tsv");
  try {
    const biomniDir = join(process.cwd(), "data/demo/biomni");
    let runnerStagedDemo = false;
    if (pipelineId === "plot-agent-v1") {
      await copyFile(join(process.cwd(), "data/demo/deg.tsv"), join(destIn, "table.tsv")).catch(async () => {
        await copyFile(demoCounts, join(destIn, "table.tsv"));
      });
    } else if (await stageServerRunnerDemo(pipelineId, destIn)) {
      // A real runner's own demo is its complete input. The strict runners refuse
      // any extra file, so the generic BioAgent snippets must not be added next to it.
      runnerStagedDemo = true;
    } else if (pipelineId === "biogenius-v1") {
      await copyFile(biogeniusDemo, join(destIn, "demo-counts.tsv"));
    } else if (pipelineId === "bulk-rnaseq-fastq-v1") {
      // Real paired reads simulated from the plasmid the Tianhe STAR index is
      // built from (data/demo/ref/lentiCRISPRv2.fa). The previous 4-record demo
      // aligned fine but left featureCounts with no pairs to count.
      await copyFile(join(process.cwd(), "data/demo/sample_R1.fastq.gz"), join(destIn, "sample_R1.fastq.gz"));
      await copyFile(join(process.cwd(), "data/demo/sample_R2.fastq.gz"), join(destIn, "sample_R2.fastq.gz"));
    } else {
      await copyFile(demoCounts, join(destIn, "counts.tsv"));
      await copyFile(demoMeta, join(destIn, "metadata.tsv"));
    }
    if (!runnerStagedDemo) {
      await copyFile(join(biomniDir, "genes.txt"), join(destIn, "biomni-genes.txt")).catch(() => undefined);
      await copyFile(join(biomniDir, "addgene_grna_head.csv"), join(destIn, "biomni-grna.csv")).catch(() => undefined);
      await copyFile(join(biomniDir, "plentiCRISPR.fa"), join(destIn, "biomni-plentiCRISPR.fa")).catch(() => undefined);
    }
    await writeFile(
      join(workDir, "out", "demo-note.txt"),
      `explicit demo inputs (useDemoData=true)${runnerStagedDemo ? "" : " plus BioAgent bundled snippets under data/demo/biomni/"}\n${
        pipelineId === "bulk-rnaseq-fastq-v1"
          ? "FASTQ demo = 20k simulated paired reads (150bp) sampled from the E. coli K-12 MG1655 genes the Tianhe STAR index is built from; see data/demo/ref/ecoli.fna + ecoli.gtf\n"
          : ""
      }`,
    );
    for (const name of await (await import("fs/promises")).readdir(destIn)) {
      const path = join(destIn, name);
      const buf = await readFile(path);
      manifest.push({ id: `demo:${name}`, name, kind: "demo", sizeBytes: String(buf.length), sha256: sha256Buffer(buf), stagedPath: path, source: "demo" });
    }
  } catch {
    throw new MissingInputError();
  }
  return manifest;
}

/**
 * Scheduler COMPLETED, but this retrieve found no remote artifacts and the
 * local out/ is also missing the SKU's required files. Keep the job open for
 * a few polls (a late flush can still land), then fail closed and settle as
 * a failure. A dropped link never reaches here.
 */
async function holdOrFailEmptyTianheRetrieve(
  job: { id: string },
  meta: WorkflowMeta,
  logTail: string,
  opts?: { request?: Request },
): Promise<void> {
  const polls = Math.max(0, Number(meta.emptyArtifactPolls) || 0) + 1;
  const limit = tianheEmptyArtifactPollLimit();
  const note = `调度已 COMPLETED，但远端和本地 out/ 都没有产物（${polls}/${limit}）`;
  const closing = polls >= limit;
  const tail = `${logTail}\n[stage-out] ${note}${closing ? "，已失败关闭。" : "，继续回收。"}`.slice(-4000);
  if (!closing) {
    await prisma.job.update({
      where: { id: job.id },
      data: {
        logTail: tail,
        workflowMetaJson: serializeWorkflowMeta({ ...meta, emptyArtifactPolls: polls }),
      },
    });
    return;
  }
  await prisma.job.update({
    where: { id: job.id },
    data: {
      status: "failed",
      endedAt: new Date(),
      error: `${note}，已失败关闭。`,
      logTail: tail,
      workflowMetaJson: serializeWorkflowMeta({
        ...meta,
        emptyArtifactPolls: polls,
        falseCompletionGuard: "blocked",
      }),
    },
  });
  const failed = await prisma.job.findUniqueOrThrow({
    where: { id: job.id },
    include: { bill: true, plan: true },
  });
  await finalizeTerminalJob(failed, opts);
}

async function terminalBillAmount(input: {
  pipelineId: string;
  userId: string;
  projectId: string;
  jobId: string;
  cpus: number;
  elapsedSec: number;
  tokenFen: number;
  sampleCount: number;
  timeSec: number;
  status: string;
  dryRun?: boolean;
}): Promise<{ computeFen: number; actualFen: number }> {
  if (input.dryRun) return { computeFen: 0, actualFen: 0 };
  const compute = coreHourFen(input.cpus, input.elapsedSec);
  const price = input.status === "completed" ? pipelinePriceFen(input.pipelineId, input.sampleCount, input.timeSec) : 0;
  return { computeFen: compute, actualFen: compute + input.tokenFen + price };
}

export async function syncJob(jobId: string, opts?: { request?: Request }) {
  const runtimeJob = await prisma.job.findFirst({ where: { id: jobId, adapter: "agent-runtime" }, include: { bill: true, plan: true } });
  if (runtimeJob) {
    const { closeRuntimeBilling } = await import("@/lib/agent/runtime/billing");
    const run = await prisma.agentRun.findUnique({ where: { billingJobId: jobId } });
    if (run && ["completed", "failed", "cancelled"].includes(run.status)) {
      await closeRuntimeBilling(run.id, run.status as "completed" | "failed" | "cancelled", opts?.request);
    }
    return prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true, plan: true } });
  }

  await tickWatchdog(jobId);
  const job = await prisma.job.findUnique({ where: { id: jobId }, include: { bill: true, plan: true } });
  if (!job) throw new Error("job missing");
  if (["completed", "failed", "paused_forfeit", "cancelled"].includes(job.status)) {
    await finalizeTerminalJob(job, opts);
    return prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true, plan: true } });
  }

  const meta = parseWorkflowMeta(job.workflowMetaJson);
  const planParams = job.plan ? (JSON.parse(job.plan.paramsJson || "{}") as Record<string, unknown>) : {};
  const hasChainSteps = Array.isArray(planParams.chainSteps) && planParams.chainSteps.length > 0;
  if (
    meta.orchestration &&
    job.adapter === "biogenius" &&
    (job.pipelineId === "biogenius-v1" || hasChainSteps)
  ) {
    const lease = await claimBiogeniusLease(job.id);
    if (!lease) {
      return prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true, plan: true } });
    }
    const taskId = String(planParams.taskId || job.externalId.replace(/^biogenius-/, "") || job.id).slice(0, 24);
    const files = Array.isArray(planParams.files) ? (planParams.files as string[]) : [];
    const workDir = jobWorkDir(job.userId, job.projectId, job.id);
    try {
      await advanceBiogeniusOrchestration({
        jobId: job.id,
        userId: job.userId,
        taskId,
        workDir,
        files,
        confirmToken: meta.confirmToken || "",
      });
    } finally {
      await releaseBiogeniusLease(job.id, lease);
    }
    const advanced = await prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true, plan: true } });
    if (["completed", "failed", "cancelled"].includes(advanced.status)) await finalizeTerminalJob(advanced, opts);
    return prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true, plan: true } });
  }

  const adapter = getAdapter(job.adapter);
  if (!job.externalId) return job;
  const st = await adapter.status(job.externalId);

  if (st.status === "paused_forfeit") return prisma.job.findUniqueOrThrow({ where: { id: jobId } });

  if (st.status === "completed") {
    const workDir = jobWorkDir(job.userId, job.projectId, job.id);
    if (job.adapter === "mock" && !productionOffHostCompute()) {
      try {
        if (job.pipelineId === "bulk-rnaseq-v1") {
          await runBulkRnaseqLocal({ workDir, onLog: () => undefined });
        } else if (job.pipelineId === "bulk-rnaseq-fastq-v1") {
          await runBulkRnaseqFastqLocal({ workDir, onLog: () => undefined });
        } else if (job.pipelineId === "plot-agent-v1") {
          const src = join(workDir, "in", "table.tsv");
          const text = await readFile(src, "utf8");
          await runPlotIsolated({ kind: "volcano", sourceText: text, workDir, outDir: join(workDir, "out") });
        } else if (hasRealRunner(job.pipelineId)) {
          await executeRealRunner({ pipelineId: job.pipelineId, workDir });
        } else {
          await runPipelineStub({ pipelineId: job.pipelineId, workDir });
        }
      } catch {
        /* fixture best-effort */
      }
    }
    if (job.adapter === "tianhe-yh" && adapter.stageOut) {
      try {
        await adapter.stageOut({
          userId: job.userId,
          jobId: job.id,
          projectId: job.projectId,
          pipelineId: job.pipelineId,
          workDir,
        });
      } catch (error) {
        if (!(error instanceof TianheEmptyArtifactsError)) throw error;
        await holdOrFailEmptyTianheRetrieve(job, meta, st.logTail, opts);
        return prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true, plan: true } });
      }
    }
    await publishJobCode(job.adapter, workDir);
    const deliveryCheck = await buildCheckReport(workDir, job.pipelineId);
    const invalidOutputs = [...deliveryCheck.missing, ...deliveryCheck.empty];
    if (invalidOutputs.length > 0) {
      await prisma.job.update({
        where: { id: job.id },
        data: {
          status: "failed",
          endedAt: new Date(),
          error: `交付验收失败：必需产物缺失或为空 ${invalidOutputs.join(", ")}`,
          logTail: st.logTail,
        },
      });
      if (job.bill) {
        const amount = await terminalBillAmount({
          pipelineId: job.pipelineId,
          userId: job.userId,
          projectId: job.projectId,
          jobId: job.id,
          cpus: job.cpus,
          elapsedSec: st.elapsedSec,
          tokenFen: job.bill.tokenFen,
          sampleCount: 1,
          timeSec: job.timeSec,
          status: "failed",
        });
        await closeJobBill({
          billId: job.bill.id,
          jobId: job.id,
          workflowMetaJson: job.workflowMetaJson,
          actualFen: amount.actualFen,
          note: "交付验收失败结算",
          request: opts?.request,
        });
      }
      return prisma.job.findUniqueOrThrow({ where: { id: jobId } });
    }
    await prisma.job.update({
      where: { id: job.id },
      data: { status: "needs_review", logTail: st.logTail, endedAt: new Date() },
    });
    if (job.bill) {
      const plan = await prisma.analysisPlan.findUnique({ where: { id: job.planId || "" } });
      const samples = plan?.sampleCount ?? 1;
      const amount = await terminalBillAmount({
        pipelineId: job.pipelineId,
        userId: job.userId,
        projectId: job.projectId,
        jobId: job.id,
        cpus: job.cpus,
        elapsedSec: st.elapsedSec,
        tokenFen: job.bill.tokenFen,
        sampleCount: samples,
        timeSec: job.timeSec,
        status: "completed",
      });
      await prisma.taskBill.update({
        where: { id: job.bill.id },
        data: { computeFen: amount.computeFen },
      });
      await closeJobBill({
        billId: job.bill.id,
        jobId: job.id,
        workflowMetaJson: job.workflowMetaJson,
        actualFen: amount.actualFen,
        note: "任务完成结算",
        request: opts?.request,
      });
    }
    await prisma.job.update({
      where: { id: job.id },
      data: { status: "completed", workflowStage: shortPathCompletedStage() },
    });
    if (job.planId) {
      await prisma.analysisPlan.update({
        where: { id: job.planId },
        data: { workflowStage: shortPathCompletedStage() },
      });
    }
    await writeDeliveryProvenance(job, { status: st.status, elapsedSec: st.elapsedSec });
    await indexJobOutputs(job.userId, job.projectId, job.id);
  } else if (st.status === "failed" || st.status === "cancelled") {
    const revise = job.adapter === "biogenius";
    await prisma.job.update({
      where: { id: job.id },
      data: {
        status: st.status,
        workflowStage: revise ? "revise_draft" : job.workflowStage,
        logTail: st.logTail,
        endedAt: new Date(),
        error: userFacingAdapterError(st.logTail) || st.status,
      },
    });
    if (revise && job.planId) {
      await prisma.analysisPlan.update({
        where: { id: job.planId },
        data: { status: "draft", workflowStage: "revise_draft" },
      });
    } else if (job.planId && (st.status === "cancelled" || !job.startedAt)) {
      // Cancel, or failure before the job ever started (no startedAt): the plan
      // goes back to an approvable lock instead of staying confirmed/confirming.
      const replacement = await prisma.job.findFirst({
        where: { planId: job.planId, id: { not: job.id }, status: { notIn: ["cancelled", "failed"] } },
        select: { id: true },
      });
      if (!replacement) {
        await revertPlanToDraft(job.planId, "plan", ["confirming", "confirmed"]);
      }
    }
    if (job.bill) {
      const amount = await terminalBillAmount({
        pipelineId: job.pipelineId,
        userId: job.userId,
        projectId: job.projectId,
        jobId: job.id,
        cpus: job.cpus,
        elapsedSec: st.elapsedSec,
        tokenFen: job.bill.tokenFen,
        sampleCount: job.plan?.sampleCount ?? 1,
        timeSec: job.timeSec,
        status: st.status,
      });
      await closeJobBill({
        billId: job.bill.id,
        jobId: job.id,
        workflowMetaJson: job.workflowMetaJson,
        actualFen: amount.actualFen,
        note: st.status === "cancelled" ? "取消结算" : "失败结算",
        mode: st.status === "cancelled" ? "forfeit" : "settle",
        request: opts?.request,
      });
    }
  } else {
    await prisma.job.update({
      where: { id: job.id },
      data: { status: st.status, logTail: st.logTail },
    });
  }
  return prisma.job.findUniqueOrThrow({ where: { id: jobId }, include: { bill: true, plan: true } });
}

/**
 * Minimal job shape for delivery provenance + terminal finalization. The
 * prisma Job (with bill/plan includes) satisfies this structurally.
 */
type FinalizableJob = {
  id: string;
  userId: string;
  projectId: string;
  planId?: string | null;
  pipelineId: string;
  adapter: string;
  externalId: string;
  status: string;
  cpus: number;
  memMb: number;
  timeSec: number;
  adapterElapsedSec: number;
  startedAt: Date | null;
  endedAt: Date | null;
  error?: string;
  workflowMetaJson: string | null;
  bill?: { id: string; status: string; tokenFen: number } | null;
  plan?: { sampleCount: number; paramsJson: string } | null;
};

/**
 * Ship delivery provenance inside every completed package: exact input
 * binding (ids + sha256), runtime/container pin, scheduler id, queue, timing,
 * and execution mode. This is what makes a delivered result auditable and
 * reproducible, and what separates live from dry-run deliveries.
 */
async function writeDeliveryProvenance(job: FinalizableJob, outcome: { status: string; elapsedSec: number }) {
  const pipe = getPipeline(job.pipelineId);
  const pin = pipelineRuntimePin(pipe);
  let planParams: Record<string, unknown> = {};
  if (job.plan?.paramsJson) {
    try {
      planParams = JSON.parse(job.plan.paramsJson) as Record<string, unknown>;
    } catch {
      planParams = {};
    }
  }
  const meta = parseWorkflowMeta(job.workflowMetaJson);
  const boundInputs = Array.isArray(planParams.inputManifest) ? planParams.inputManifest : [];
  const outDir = join(jobWorkDir(job.userId, job.projectId, job.id), "out");
  const onTianhe = job.adapter === "tianhe-yh" || job.adapter === "hpc-agent";
  const fileDigest = async (rel: string): Promise<string | null> => {
    try {
      return createHash("sha256").update(await readFile(join(outDir, rel))).digest("hex");
    } catch {
      return null;
    }
  };
  let tianheCode: { platformRevision: string; fileListSha256: string } | null = null;
  let commandDigest: string | null = null;
  if (onTianhe) {
    try {
      const rev = JSON.parse(await readFile(join(outDir, "code", "tianhe", "REVISION.json"), "utf8")) as {
        platformRevision?: string;
        fileListSha256?: string;
      };
      tianheCode = { platformRevision: rev.platformRevision || "unknown", fileListSha256: rev.fileListSha256 || "" };
    } catch {
      tianheCode = null;
    }
    try {
      commandDigest = (await readFile(commandDigestPath(jobWorkDir(job.userId, job.projectId, job.id)), "utf8")).trim();
    } catch {
      commandDigest = null;
    }
  }
  const provenance = {
    schema: "biogenius.delivery-provenance/v1",
    jobId: job.id,
    pipelineId: job.pipelineId,
    pipelineName: pipe.name,
    adapter: job.adapter,
    executionMode: meta.agentDryRun === true || meta.agentExecutionMode === "dry_run" ? "dry_run" : "live",
    schedulerExternalId: job.externalId || null,
    queue: typeof planParams.queue === "string" ? planParams.queue : pin.queue,
    resources: { cpus: job.cpus, memMb: job.memMb, timeSec: job.timeSec },
    runtime: {
      sifPath: pin.sifPath,
      imageVersion: pin.imageVersion,
      moduleName: pin.moduleName,
      script: pin.script,
    },
    // `producedBy` says which code made the results. For Tianhe jobs that is the
    // pipelines/tianhe runtime, not the customer demo script in code/analysis.py.
    producedBy: onTianhe ? "tianhe-runtime" : "customer-script",
    scheduler: onTianhe && commandDigest ? { submitCommandSha256: commandDigest } : null,
    tianheCode,
    outputChecksums: onTianhe
      ? { file: "SHA256SUMS", sha256: await fileDigest("SHA256SUMS"), verifiedOnRetrieve: true }
      : null,
    analysis:
      typeof planParams.analysisScript === "string"
        ? onTianhe
          ? {
              role: "demo-step-log",
              script: planParams.analysisScript,
              seed: typeof planParams.analysisSeed === "number" ? planParams.analysisSeed : null,
              note: "Local step log shipped for reading. It did not produce the delivered results.",
              rerun: "bash code/tianhe/run_task.sh（见 code/REPRODUCE.md）",
            }
          : {
              role: "produced-results",
              script: planParams.analysisScript,
              seed: typeof planParams.analysisSeed === "number" ? planParams.analysisSeed : null,
              rerun: "python3 code/analysis.py",
            }
        : null,
    inputs: boundInputs.map((entry) => {
      const e = entry as Record<string, unknown>;
      return {
        id: String(e.id ?? ""),
        name: String(e.name ?? ""),
        kind: String(e.kind ?? ""),
        sizeBytes: String(e.sizeBytes ?? ""),
        sha256: String(e.sha256 ?? ""),
        stagedPath: String(e.stagedPath ?? ""),
        source: String(e.source ?? ""),
      };
    }),
    timing: {
      startedAt: job.startedAt ? job.startedAt.toISOString() : null,
      endedAt: (job.endedAt ?? new Date()).toISOString(),
      adapterElapsedSec: Math.max(0, Math.round(outcome.elapsedSec)),
    },
    outcome: { status: outcome.status },
    generatedAt: new Date().toISOString(),
  };
  try {
    await writeFile(
      join(jobWorkDir(job.userId, job.projectId, job.id), "out", "PROVENANCE.json"),
      JSON.stringify(provenance, null, 2),
    );
  } catch (error) {
    // Metadata write must not block completion: the artifact gate + acceptance
    // checks already prove the delivery itself. Surface in the server log.
    console.error("[provenance] write failed", job.id, error);
  }
}

/**
 * Per-SKU delivery acceptance: a completed job must actually contain the
 * SKU's declared required outputs. SKUs without an explicit deliverySpec
 * whose runner assembles the stub/gateway delivery envelope fall back to
 * REPORT.md + MANIFEST.tsv (see catalog.requiredOutputsFor), so a completed
 * job with an empty out/ fails acceptance and settles as failed instead of
 * billing as a deliverable. Zero-byte files count as empty evidence.
 * demo / local-fastq runners keep their own acceptance (they do not assemble
 * that envelope).
 */
/** Empty zero-byte files count as missing evidence (same rule used by syncJob). */
async function buildCheckReport(workDir: string, pipelineId: string): Promise<CheckReport> {
  const required = requiredOutputsFor(pipelineId);
  const missing: string[] = [];
  const empty: string[] = [];
  const { stat } = await import("fs/promises");
  for (const rel of required) {
    try {
      const info = await stat(join(workDir, "out", rel));
      if (!info.isFile()) missing.push(rel);
      else if (info.size === 0) empty.push(rel);
    } catch {
      missing.push(rel);
    }
  }
  return {
    schema: "biogenius.check-report/v1",
    ok: missing.length === 0 && empty.length === 0,
    required,
    missing,
    empty,
    generatedAt: new Date().toISOString(),
  };
}

// Exported for the delivery-gate state-transition tests (see workflow-gates / delivery tests).
export async function finalizeTerminalJob(job: FinalizableJob, opts?: { request?: Request }) {
  const elapsedSec =
    job.adapterElapsedSec ||
    (job.startedAt ? Math.max(1, Math.round(((job.endedAt || new Date()).getTime() - job.startedAt.getTime()) / 1000)) : 1);
  const dryRun = isAgentDryRun(job.workflowMetaJson);

  // Delivery acceptance must run before any success settle. Empty or missing
  // required outputs flip the bill to the failed path (compute+token only).
  let billAsStatus = job.status;
  let deliveryCheckReport: CheckReport | undefined;
  if (job.status === "completed" && !dryRun) {
    deliveryCheckReport = await buildCheckReport(jobWorkDir(job.userId, job.projectId, job.id), job.pipelineId);
    const invalidOutputs = [...deliveryCheckReport.missing, ...deliveryCheckReport.empty];
    if (invalidOutputs.length) {
      await recordRecoveryEvent({
        jobId: job.id,
        kind: "manual_intervention",
        automated: false,
        note: `delivery check failed: ${invalidOutputs.join(", ")}`,
      });
      const meta = parseWorkflowMeta(job.workflowMetaJson);
      await prisma.job.update({
        where: { id: job.id },
        data: {
          status: "failed",
          error: `完成门禁失败：必需交付物缺失或为空：${invalidOutputs.join(", ")}`,
          workflowStage: "revise_draft",
          workflowMetaJson: serializeWorkflowMeta({
            ...meta,
            falseCompletionGuard: "blocked",
            checkFailed: true,
            reportBlocked: true,
          }),
        },
      });
      billAsStatus = "failed";
    }
  }

  if (job.bill?.status === "running") {
    const amount = await terminalBillAmount({
      pipelineId: job.pipelineId,
      userId: job.userId,
      projectId: job.projectId,
      jobId: job.id,
      cpus: job.cpus,
      elapsedSec,
      tokenFen: job.bill.tokenFen,
      sampleCount: job.plan?.sampleCount ?? 1,
      timeSec: job.timeSec,
      status: billAsStatus,
      dryRun,
    });
    await prisma.taskBill.update({ where: { id: job.bill.id }, data: { computeFen: amount.computeFen } });
    const forfeit = billAsStatus === "cancelled" || billAsStatus === "paused_forfeit";
    await closeJobBill({
      billId: job.bill.id,
      jobId: job.id,
      workflowMetaJson: job.workflowMetaJson,
      actualFen: amount.actualFen,
      note: dryRun ? `terminal:dry_run:${billAsStatus}` : `terminal:${billAsStatus}`,
      mode: forfeit ? "forfeit" : "settle",
      request: opts?.request,
    });
    if (!dryRun) {
      try {
        await recordSubscriptionUsage({
          userId: job.userId,
          kind: "job",
          refId: job.id,
          fenEquivalent: amount.actualFen,
        });
      } catch (error) {
        console.error("[subscription-usage] job meter failed", job.id, error);
      }
    }
  }
  if (job.planId && (billAsStatus === "cancelled" || (billAsStatus === "failed" && !job.startedAt))) {
    // A later approve may already have opened a new job on this plan. Reverting
    // then would unlock a plan whose replacement job is live.
    const replacement = await prisma.job.findFirst({
      where: { planId: job.planId, id: { not: job.id }, status: { notIn: ["cancelled", "failed"] } },
      select: { id: true },
    });
    if (!replacement) {
      await revertPlanToDraft(job.planId, "plan", ["confirming", "confirmed"]);
    }
  }
  if (billAsStatus === "completed") {
    const checkReport =
      deliveryCheckReport ||
      (dryRun
        ? {
            schema: "biogenius.check-report/v1" as const,
            ok: true,
            required: [] as string[],
            missing: [] as string[],
            empty: [] as string[],
            generatedAt: new Date().toISOString(),
          }
        : await buildCheckReport(jobWorkDir(job.userId, job.projectId, job.id), job.pipelineId));
    // Dry-run completions are protocol pseudo-results: settle zero, skip packaging.
    if (!dryRun) {
      await publishJobCode(job.adapter, jobWorkDir(job.userId, job.projectId, job.id));
      await writeDeliveryProvenance(job, { status: job.status, elapsedSec });
      await indexJobOutputs(job.userId, job.projectId, job.id);
    }
    await appendExecutionLedger({
      jobId: job.id,
      phase: "terminal",
      status: "completed",
      adapter: job.adapter,
      evidenceKind: parseWorkflowMeta(job.workflowMetaJson).evidenceKind,
      resources: {
        cpus: job.cpus,
        memMb: job.memMb,
        timeSec: job.timeSec,
        elapsedSec,
      },
      cost: job.bill
        ? {
            computeFen: dryRun ? 0 : job.bill.status === "running" ? coreHourFen(job.cpus, elapsedSec) : undefined,
            tokenFen: dryRun ? 0 : job.bill.tokenFen,
            actualFen: dryRun ? 0 : undefined,
          }
        : undefined,
      checkReport,
    });
  }
  if (billAsStatus === "failed") {
    await appendExecutionLedger({
      jobId: job.id,
      phase: "terminal",
      status: "failed",
      adapter: job.adapter,
      evidenceKind: parseWorkflowMeta(job.workflowMetaJson).evidenceKind,
      error: job.error,
      resources: {
        cpus: job.cpus,
        memMb: job.memMb,
        timeSec: job.timeSec,
        elapsedSec,
      },
      cost: job.bill ? { tokenFen: job.bill.tokenFen } : undefined,
      checkReport: deliveryCheckReport || {
        schema: "biogenius.check-report/v1",
        ok: false,
        required: [],
        missing: [],
        empty: [],
        generatedAt: new Date().toISOString(),
      },
    });
    // L1 self-improvement: sediment a postmortem lesson (idempotent, fail-closed).
    const { ingestFailedJob } = await import("@/lib/ops/postmortem");
    await ingestFailedJob(job.id);
  }
  await prisma.job.updateMany({
    where: { id: job.id, endedAt: null },
    data: { endedAt: new Date() },
  });
}

/**
 * Serialize gateway phase transitions across the worker and browser polling.
 * A lease expires after a process crash so a later worker can resume the task.
 */
async function claimBiogeniusLease(jobId: string): Promise<string | null> {
  const token = nanoid(24);
  const now = new Date();
  const until = new Date(now.getTime() + 15 * 60 * 1000);
  const claimed = await prisma.job.updateMany({
    where: {
      id: jobId,
      adapter: "biogenius",
      status: { in: ["queued", "running"] },
      OR: [{ workerLeaseUntil: null }, { workerLeaseUntil: { lt: now } }],
    },
    data: { workerLeaseUntil: until, workerLeaseToken: token },
  });
  return claimed.count === 1 ? token : null;
}

async function releaseBiogeniusLease(jobId: string, token: string) {
  await prisma.job.updateMany({
    where: { id: jobId, workerLeaseToken: token },
    data: { workerLeaseUntil: null, workerLeaseToken: null },
  });
}

/**
 * Index `out/` into ProjectFile rows.
 *
 * The id for a given `relPath` stays put across re-indexes. Deleting and
 * recreating the row gave every plan that bound the output a dangling id
 * (`selected project file is missing`), even though the bytes were the same
 * `{jobId}/out/{name}` path.
 */
export async function indexJobOutputs(userId: string, projectId: string, jobId: string) {
  const { readdir, readFile, stat } = await import("fs/promises");
  const dir = join(jobWorkDir(userId, projectId, jobId), "out");
  const names: string[] = [];
  try {
    const walk = async (root: string, prefix = ""): Promise<void> => {
      for (const entry of await readdir(root, { withFileTypes: true })) {
        const rel = prefix ? join(prefix, entry.name) : entry.name;
        if (entry.isDirectory()) await walk(join(root, entry.name), rel);
        else if (entry.isFile()) names.push(rel);
      }
    };
    await walk(dir);
  } catch {
    return;
  }
  const relPrefix = join(userId, projectId, jobId, "out");
  const prefix = relPrefix.endsWith(sep) ? relPrefix : relPrefix + sep;
  const existing = await prisma.projectFile.findMany({
    where: { projectId, relPath: { startsWith: prefix } },
  });
  const keep = new Set<string>();
  for (const name of names) {
    const full = join(dir, name);
    const info = await stat(full);
    const hash = createHash("sha256").update(await readFile(full)).digest("hex");
    const lower = name.toLowerCase();
    const mime = lower.endsWith(".png")
      ? "image/png"
      : lower.endsWith(".svg")
        ? "image/svg+xml"
        : lower.endsWith(".pdf")
          ? "application/pdf"
          : lower.endsWith(".json")
            ? "application/json"
            : lower.endsWith(".tsv")
              ? "text/tab-separated-values"
              : lower.endsWith(".md") || lower.endsWith(".txt")
                ? "text/plain"
                : "application/octet-stream";
    const relPath = join(relPrefix, name);
    const data = {
      kind: mime.startsWith("image/") ? "plot" : "output",
      name,
      mime,
      size: BigInt(info.size),
      sha256: hash,
    };
    const matches = existing.filter((row) => row.relPath === relPath);
    if (matches.length) {
      for (const row of matches) {
        await prisma.projectFile.update({ where: { id: row.id }, data });
        keep.add(row.id);
      }
      continue;
    }
    const created = await prisma.projectFile.create({
      data: { projectId, relPath, ...data },
    });
    keep.add(created.id);
  }
  const stale = existing.filter((row) => !keep.has(row.id)).map((row) => row.id);
  if (stale.length) await prisma.projectFile.deleteMany({ where: { id: { in: stale } } });
}

export async function cancelJob(jobId: string, userId: string, opts?: { request?: Request }) {
  const job = await prisma.job.findFirst({ where: { id: jobId, userId }, include: { bill: true } });
  if (!job) throw new Error("job missing");
  const adapter = getAdapter(job.adapter);
  if (job.externalId) await adapter.cancel(job.externalId);
  if (job.adapter === "agent-runtime") {
    // The runtime owner confirms termination and closes the original authority.
    // Adapter cancellation is only intent while an execution is still active.
    return prisma.job.findUniqueOrThrow({ where: { id: jobId } });
  }
  await prisma.job.update({ where: { id: job.id }, data: { status: "cancelled", endedAt: new Date() } });
  if (job.bill && job.bill.status === "running") {
    await closeJobBill({
      billId: job.bill.id,
      jobId: job.id,
      workflowMetaJson: job.workflowMetaJson,
      actualFen: job.bill.tokenFen,
      note: "用户取消",
      mode: "forfeit",
      request: opts?.request,
    });
  }
  // The plan was claimed as `confirming` before the adapter accepted the job,
  // and stays `confirmed` after a successful submit. Either way a cancel must
  // return it to the approvable locked/draft state so the next approve creates
  // a new job instead of replaying this one.
  if (job.planId) {
    await revertPlanToDraft(job.planId, "plan", ["confirming", "confirmed"]);
  }
  return prisma.job.findUniqueOrThrow({ where: { id: jobId } });
}
