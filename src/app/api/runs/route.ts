import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";
import { mergeRuns, summarizeRuns } from "@/lib/runs/unified";
import { requireLinkedUser } from "@/lib/control/session-user";
import { capabilityAllowed, capabilityDeniedBody } from "@/lib/runtime/capability-gate";
import { maintenanceBlocked } from "@/lib/runtime/maintenance-http";
import { ensureProject, resolvePlanSpec } from "@/lib/hpc/jobs";
import { inferSampleCountFromFastq } from "@/lib/data/fastq";
import { AGENT_ENGINE_VERSION, appendRunEvent } from "@/lib/agent/runtime/store";
import { hashRunSpec, specIdFromIdempotencyKey } from "@/lib/agent/runtime/run-spec";
import { runtimeCostCeiling } from "@/lib/agent/runtime/billing";
import { runMaxToolCalls } from "@/lib/agent/loop-budget";
import { freezeRuntimeSubmission, reviewRuntimePlan } from "@/lib/agent/runtime/preflight";
import { readReviewedSequence } from "@/lib/agent/runtime/reviewed-input";
import { insertNewRunProvenance } from "@/lib/agent/runtime/runtime-execution-provenance";
import { resolveFundingContext } from "@/lib/agent/runtime/runtime-funding-context";
import { insertNewFundingOrigin } from "@/lib/agent/runtime/runtime-funding-origin";
import { closeGrantSql } from "@/lib/agent/runtime/runtime-billing-close-guard";
import { assertProConcurrency, assertProDailyUsage, ProLimitError } from "@/lib/billing/pro-subscription";

export const dynamic = "force-dynamic";

/**
 * Read-only aggregation over the two execution surfaces.
 *
 * This is the first slice of the `/api/runs` convergence described in
 * `docs/backend/AUDIT-20261103.md`: the legacy `/api/jobs` and
 * `/api/agent-runs` collections stay untouched, and this endpoint exposes one
 * ordered list plus counters so a caller does not have to merge them itself.
 *
 * It never writes, never triggers the watchdog and never touches billing, so
 * adding it cannot change the behaviour of the existing routes.
 */

const DEFAULT_TAKE = 30;
const MAX_TAKE = 100;

function parseTake(value: string | null): number {
  const parsed = Number(value ?? DEFAULT_TAKE);
  if (!Number.isFinite(parsed)) return DEFAULT_TAKE;
  return Math.min(Math.max(Math.trunc(parsed), 1), MAX_TAKE);
}

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();

  const url = new URL(req.url);
  const take = parseTake(url.searchParams.get("take"));
  const projectId = url.searchParams.get("projectId");
  const where = projectId ? { userId, projectId } : { userId };

  const [jobs, agentRuns] = await Promise.all([
    prisma.job.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        userId: true,
        projectId: true,
        planId: true,
        pipelineId: true,
        adapter: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.agentRun.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        userId: true,
        projectId: true,
        planId: true,
        status: true,
        engineVersion: true,
        billingJobId: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  ]);

  const runs = mergeRuns(jobs, agentRuns).slice(0, take);
  const summary = summarizeRuns(runs);

  return NextResponse.json({
    runs: runs.map((run) => ({
      ...run,
      createdAt: run.createdAt.toISOString(),
      updatedAt: run.updatedAt.toISOString(),
    })),
    summary: {
      total: summary.total,
      byStatus: summary.byStatus,
      byKind: summary.byKind,
      oldestActive: summary.oldestActive
        ? {
            ...summary.oldestActive,
            createdAt: summary.oldestActive.createdAt.toISOString(),
            updatedAt: summary.oldestActive.updatedAt.toISOString(),
          }
        : null,
    },
    take,
  });
}

/**
 * Submit a run directly — no draft plan, no lock, no confirm.
 *
 * biomni upstream has no plan object: a turn resolves its inputs, is approved
 * for a budget, and runs. This is that shape. The resolved spec is hashed into
 * `AgentRun.inputHash` and sealed into revision 1, which is exactly what the
 * approval and execution-grant paths already read, so nothing is trusted less
 * than before — there is simply no intermediate row left to keep in sync.
 *
 * Submission and approval stay two calls on purpose: money moves at approval, so
 * the caller gets the priced revision first and posts
 * `/api/agent-runs/:id/plans/:revision/approve` after the user has seen it.
 */
export async function POST(req: Request) {
  const blocked = maintenanceBlocked("runs");
  if (blocked) return blocked;
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  if (!capabilityAllowed("hpcPipelines")) {
    return NextResponse.json(capabilityDeniedBody("hpcPipelines"), { status: 503 });
  }

  let body: {
    pipelineId?: unknown; params?: unknown; cpus?: unknown; memMb?: unknown; timeSec?: unknown;
    sampleCount?: unknown; conversationId?: unknown; idempotencyKey?: unknown; message?: unknown;
  };
  try { body = await req.json() as typeof body; } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  if (typeof body.pipelineId !== "string" || !body.pipelineId || body.pipelineId.length > 120) {
    return NextResponse.json({ error: "pipelineId required" }, { status: 400 });
  }
  if (body.params !== undefined && (!body.params || typeof body.params !== "object" || Array.isArray(body.params))) {
    return NextResponse.json({ error: "invalid_params" }, { status: 400 });
  }
  const params = (body.params ?? {}) as Record<string, unknown>;

  // Only the two live execution modes may submit; the retired SKU track is gone.
  const isA1 = params.execution === "a1";
  const reviewed = params.execution === "reviewed-upstream-tool";
  if (!isA1 && !reviewed) return NextResponse.json({ error: "sku_track_removed" }, { status: 410 });
  if (reviewed && (body.pipelineId !== "biogenius-v1" || params.reviewedTool !== "find_restriction_sites")) {
    return NextResponse.json({ error: "reviewed_tool_not_allowed" }, { status: 400 });
  }

  // A1 may request a smaller bounded envelope; validate before any write so an
  // invalid value cannot leave a half-built run behind.
  const a1Resources: { memMb?: number; timeSec?: number } = {};
  if (isA1) {
    const { memMb, timeSec } = body;
    if (memMb !== undefined && (!Number.isSafeInteger(memMb) || (memMb as number) < 16 || (memMb as number) > 4096)) {
      return NextResponse.json({ error: "invalid_a1_resource_limits" }, { status: 400 });
    }
    if (timeSec !== undefined && (!Number.isSafeInteger(timeSec) || (timeSec as number) < 1 || (timeSec as number) > 3600)) {
      return NextResponse.json({ error: "invalid_a1_resource_limits" }, { status: 400 });
    }
    if (memMb !== undefined) a1Resources.memMb = memMb as number;
    if (timeSec !== undefined) a1Resources.timeSec = timeSec as number;
  }

  const idempotencyKey = typeof body.idempotencyKey === "string" && body.idempotencyKey.length >= 8 && body.idempotencyKey.length <= 160
    ? body.idempotencyKey
    : `runs:${randomUUID()}`;

  const project = await ensureProject(userId);
  if (typeof body.conversationId === "string") {
    const conversation = await prisma.conversation.findFirst({ where: { id: body.conversationId, userId, projectId: project.id }, select: { id: true } });
    if (!conversation) return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });
  }

  const specId = specIdFromIdempotencyKey(idempotencyKey);
  const prior = await prisma.agentRun.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey } } });
  if (prior) {
    // A replay must be the same submission. Returning the old run for a
    // different project would hide a caller bug, so that is a conflict.
    if (prior.projectId !== project.id) return NextResponse.json({ error: "idempotency_key_conflict" }, { status: 409 });
    const revision = await prisma.agentPlanRevision.findFirst({ where: { runId: prior.id }, orderBy: { revision: "desc" } });
    return NextResponse.json({ run: prior, planRevision: revision, idempotentReplay: true });
  }

  try {
    await assertProDailyUsage(userId);
    await assertProConcurrency(userId);
  } catch (error) {
    if (error instanceof ProLimitError) {
      return NextResponse.json({ error: error.code, message: error.message, ...error.details }, { status: 429 });
    }
    throw error;
  }

  let spec: Awaited<ReturnType<typeof resolvePlanSpec>>;
  try {
    spec = await resolvePlanSpec({
      userId,
      projectId: project.id,
      pipelineId: body.pipelineId,
      params,
      cpus: typeof body.cpus === "number" ? body.cpus : undefined,
      // No explicit count: infer from the reads staged in the project, the same
      // way the old draft path did, instead of freezing a catalog default.
      sampleCount: reviewed ? 1 : (typeof body.sampleCount === "number" && body.sampleCount > 0 ? body.sampleCount : (await inferSampleCountFromFastq(project.id)) || undefined),
      ...(reviewed ? { memMb: 512, timeSec: 30, routeSource: "reviewed-upstream-tool" } : {}),
      ...a1Resources,
      ...(typeof body.message === "string" ? { message: body.message } : {}),
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "plan_invalid" }, { status: 409 });
  }

  const runSpec = {
    specId,
    projectId: project.id,
    pipelineId: spec.pipelineId,
    params: spec.params,
    cpus: spec.cpus,
    memMb: spec.memMb,
    timeSec: spec.timeSec,
    sampleCount: spec.sampleCount,
  };
  let inputHash: string;
  try {
    inputHash = await hashRunSpec(runSpec);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "plan_input_binding_invalid" }, { status: 409 });
  }

  const budget = {
    cpuSeconds: spec.cpus * spec.timeSec,
    memoryMb: spec.memMb,
    maxToolCalls: runMaxToolCalls(),
    maxCostFen: runtimeCostCeiling({
      pipelineId: spec.pipelineId,
      sampleCount: spec.sampleCount,
      cpus: spec.cpus,
      timeSec: spec.timeSec,
      paramsJson: JSON.stringify(spec.params),
    }),
  };
  let submissionBundle: ReturnType<typeof freezeRuntimeSubmission>;
  let scientificReview: ReturnType<typeof reviewRuntimePlan>;
  try {
    submissionBundle = freezeRuntimeSubmission(spec.params);
    scientificReview = reviewRuntimePlan(spec.params);
    if (reviewed) await readReviewedSequence({ userId, projectId: project.id, params: spec.params });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "runtime_preflight_failed" }, { status: 409 });
  }

  const runId = randomUUID();
  try {
    const created = await prisma.$transaction(async (tx) => {
      const run = await tx.agentRun.create({ data: {
        id: runId, userId, projectId: project.id,
        conversationId: typeof body.conversationId === "string" ? body.conversationId : null,
        planId: null,
        status: "waiting_for_approval", engineVersion: AGENT_ENGINE_VERSION,
        idempotencyKey, inputHash, budgetJson: JSON.stringify(budget),
      } });
      await insertNewRunProvenance(closeGrantSql(tx), run);
      const funding = await resolveFundingContext({ runId: run.id, userId: run.userId, projectId: run.projectId }, closeGrantSql(tx).query);
      await insertNewFundingOrigin(closeGrantSql(tx), { runId: run.id, jobId: `ar_${run.id}`, userId: run.userId, projectId: run.projectId, epochId: funding.epochId }, funding.options);
      await tx.agentPlanRevision.create({ data: {
        id: randomUUID(), runId, revision: 1, status: "awaiting_approval",
        planJson: JSON.stringify({
          specId, pipelineId: spec.pipelineId, params: spec.params,
          cpus: spec.cpus, memMb: spec.memMb, timeSec: spec.timeSec,
          sampleCount: spec.sampleCount, estimateFen: spec.estimateFen,
          submissionBundle, scientificReview,
          requiresExplicitApproval: true,
        }),
        inputHash, budgetJson: JSON.stringify(budget),
      } });
      return run;
    });
    await appendRunEvent(created.id, "plan_review", { revision: 1, status: "awaiting_approval", inputHash, budget });
    return NextResponse.json({
      run: created,
      planRevision: { revision: 1, status: "awaiting_approval", inputHash, budget, scientificReview, estimateFen: spec.estimateFen },
    }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && /^funding_/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 503 });
    if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002") {
      const raced = await prisma.agentRun.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey } } });
      if (raced) {
        const revision = await prisma.agentPlanRevision.findFirst({ where: { runId: raced.id }, orderBy: { revision: "desc" } });
        return NextResponse.json({ run: raced, planRevision: revision, idempotentReplay: true });
      }
    }
    throw error;
  }
}
