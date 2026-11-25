import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { capabilityAllowed, capabilityDeniedBody } from "@/lib/runtime/capability-gate";
import { maintenanceBlocked } from "@/lib/runtime/maintenance-http";
import { ensureProject, resolvePlanSpec } from "@/lib/hpc/jobs";
import { resolveProjectAccess } from "@/lib/projects/access";
import { inferSampleCountFromFastq } from "@/lib/data/fastq";
import { getPipeline } from "@/lib/pipelines/catalog";
import { readReviewedSequence } from "@/lib/agent/runtime/reviewed-input";
import { submitRunSpec } from "@/lib/agent/runtime/submit-run";
import { assertProConcurrency, assertProDailyUsage, ProLimitError } from "@/lib/billing/pro-subscription";
import { dispatchSealedRun } from "@/lib/agent/runtime/approve-and-dispatch";
import type { RunBudget } from "@/lib/agent/runtime/submit-run";
import { reviewRuntimePlan } from "@/lib/agent/runtime/preflight";
import { a1WorkerConfigurationError } from "@/lib/agent/runtime/a1-proposal";

/**
 * The sealed resource envelope of a reviewed upstream tool: one core, 512 MiB,
 * 30 s. It is a fixed contract, so the caller may not widen it. Exported because
 * the one-shot submission and the test fixture that parks a run before dispatch
 * must apply exactly the same numbers — a fixture that drifts here would test a
 * snapshot no real request can produce.
 */
export function reviewedToolEnvelope(params: Record<string, unknown>): { cpus?: number; memMb?: number; timeSec?: number; sampleCount?: number; routeSource?: string } {
  return params.execution === "reviewed-upstream-tool"
    ? { cpus: 1, memMb: 512, timeSec: 30, sampleCount: 1, routeSource: "reviewed-upstream-tool" }
    : {};
}

/** Warnings a submission carries must be acknowledged by the caller or refused. */
export function readAcknowledgedWarnings(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return undefined;
  return value.filter((entry): entry is string => typeof entry === "string");
}

/**
 * The project a run belongs to: the thread's own project, never the oldest one.
 *
 * Dispatch and billing stay owner-only (this used to be enforced implicitly by
 * requiring the thread to sit in the owner's default project). A thread in a
 * shared project therefore still answers 404 instead of quietly billing the
 * owner of a project the caller only edits.
 */
async function conversationRunProject(userId: string, conversationId: string) {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    select: { projectId: true },
  });
  const access = conversation?.projectId ? await resolveProjectAccess(userId, conversation.projectId) : null;
  if (!conversation?.projectId || access?.role !== "owner") {
    return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });
  }
  return prisma.project.findUniqueOrThrow({ where: { id: conversation.projectId } });
}

/**
 * The one way to put work into the runtime: resolve a spec from the request,
 * seal it, price it, fund it and dispatch it — in this same request.
 *
 * biomni has no plan object and no approval step. A turn resolves its inputs and
 * runs; this is that shape. The resolved spec is hashed into `AgentRun.inputHash`
 * and sealed into revision 1, which is what the execution grant, admission and
 * policy readers consume, so nothing is trusted less than before — there is just
 * no intermediate row and no second click.
 *
 * Dispatch happens through the fenced transaction in `approve-and-dispatch`:
 * funding, the policy snapshot and the broker receipt are bound exactly as they
 * were when this was a separate call.
 */
export async function submitRunRequest(req: Request): Promise<NextResponse> {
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
    acknowledgedWarnings?: unknown;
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
  if (reviewed && (body.pipelineId !== "biomni-v1" || params.reviewedTool !== "find_restriction_sites")) {
    return NextResponse.json({ error: "reviewed_tool_not_allowed" }, { status: 400 });
  }
  const envelope = reviewedToolEnvelope(params);
  const acknowledgedWarnings = readAcknowledgedWarnings(body.acknowledgedWarnings);
  // An A1 run cannot be dispatched without a worker, and dispatch happens in this
  // same request: refusing here is what keeps a misconfigured deployment from
  // sealing a run that nothing will ever pick up.
  if (isA1) {
    const configurationError = a1WorkerConfigurationError();
    if (configurationError) return NextResponse.json({ error: configurationError }, { status: 503 });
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

  const project = typeof body.conversationId === "string"
    ? await conversationRunProject(userId, body.conversationId)
    : await ensureProject(userId);
  if (project instanceof NextResponse) return project;

  // The specId is derived inside `submitRunSpec` from the same idempotency key,
  // so the replay check below only needs the key itself.
  const prior = await prisma.agentRun.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey } } });
  if (prior) {
    // A replay must be the same submission. Returning the old run for a
    // different project would hide a caller bug, so that is a conflict.
    if (prior.projectId !== project.id) return NextResponse.json({ error: "idempotency_key_conflict" }, { status: 409 });
    const revision = await prisma.agentPlanRevision.findFirst({ where: { runId: prior.id }, orderBy: { revision: "desc" } });
    // A replay of a run whose dispatch never completed is still owed an
    // execution — but only if what it parked is a sealed revision this caller can
    // still be held to. A run left by the old two-step flow has nothing to
    // dispatch, so it is returned as it stands instead of being guessed at.
    const sealedReplay = prior.status === "waiting_for_approval"
      && revision?.status === "awaiting_approval"
      && Boolean(prior.inputHash)
      && revision.inputHash === prior.inputHash;
    if (sealedReplay) {
      const dispatched = await dispatchSealedRun({
        runId: prior.id,
        inputHash: prior.inputHash ?? "",
        budget: JSON.parse(revision!.budgetJson) as RunBudget,
        acknowledgedWarnings,
        request: req,
      });
      if (dispatched.status !== 200) return dispatched;
      const { run: liveRun } = (await dispatched.json()) as { run: unknown };
      return NextResponse.json({ run: liveRun, conversationId: prior.conversationId, planRevision: revision, idempotentReplay: true });
    }
    return NextResponse.json({ run: prior, conversationId: prior.conversationId, planRevision: revision, idempotentReplay: true });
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
      // A reviewed upstream tool is a fixed contract: one core, 512 MiB, 30s.
      // The caller may not widen it, exactly as the old draft path pinned it.
      cpus: envelope.cpus ?? (typeof body.cpus === "number" ? body.cpus : undefined),
      // No explicit count: infer from the reads staged in the project, the same
      // way the old draft path did, instead of freezing a catalog default.
      sampleCount: envelope.sampleCount ?? (typeof body.sampleCount === "number" && body.sampleCount > 0 ? body.sampleCount : (await inferSampleCountFromFastq(project.id)) || undefined),
      ...envelope,
      ...a1Resources,
      ...(typeof body.message === "string" ? { message: body.message } : {}),
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "plan_invalid" }, { status: 409 });
  }

  if (reviewed) {
    try { await readReviewedSequence({ userId, projectId: project.id, params: spec.params }); }
    catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "runtime_preflight_failed" }, { status: 409 }); }
  }

  /**
   * There is no second click in which to acknowledge a warning, so the
   * acknowledgement has to arrive with the submission itself. Refusing here —
   * before the run, its revision and its thread exist — is what keeps an
   * unsubmittable design from leaving behind a row no request can ever
   * dispatch, which is the exact failure the removed approve step used to hide.
   */
  let scientificReview: ReturnType<typeof reviewRuntimePlan>;
  try {
    scientificReview = reviewRuntimePlan(spec.params, acknowledgedWarnings ?? []);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "scientific_design_invalid" }, { status: 409 });
  }
  if (!scientificReview.submittable) {
    return NextResponse.json({ error: "scientific_review_required", scientificReview }, { status: 409 });
  }

  /**
   * A catalog submission arrives with no thread id. The sidebar is a list of
   * threads, so a run without one is unreachable after the tab is reloaded —
   * the old draft path gave such a plan its own thread at birth for exactly
   * this reason. Do it here too, once every validation has already passed so a
   * rejected submission cannot leave an empty thread behind.
   */
  let threadId: string | null = typeof body.conversationId === "string" ? body.conversationId : null;
  let createdThreadId: string | null = null;
  if (!threadId) {
    let label = "分析计划";
    try { label = getPipeline(body.pipelineId)?.name || label; } catch { /* unknown pipeline id: keep the fallback label */ }
    const thread = await prisma.conversation.create({
      data: { userId, projectId: project.id, title: label },
      select: { id: true },
    });
    threadId = thread.id;
    createdThreadId = thread.id;
  }

  try {
    const submitted = await submitRunSpec({
      userId,
      projectId: project.id,
      conversationId: threadId,
      spec,
      idempotencyKey,
      acknowledgedWarnings,
    });
    /**
     * biomni has no approval step: the request that prices the work is the
     * request that runs it. The dispatch transaction is called here, in the same
     * request, so no row is ever left waiting for a second click.
     */
    const dispatched = await dispatchSealedRun({
      runId: submitted.run.id,
      inputHash: submitted.inputHash,
      budget: submitted.budget,
      acknowledgedWarnings,
      request: req,
    });
    if (dispatched.status !== 200) return dispatched;
    const { run: liveRun } = (await dispatched.json()) as { run: unknown };
    // Read the revision back: dispatch moved it out of `awaiting_approval`, and
    // returning the pre-dispatch status would describe a state that no longer
    // exists.
    const sealed = await prisma.agentPlanRevision.findFirst({
      where: { runId: submitted.run.id },
      orderBy: { revision: "desc" },
      select: { revision: true, status: true, inputHash: true, budgetJson: true },
    });
    return NextResponse.json({
      run: liveRun,
      conversationId: threadId,
      planRevision: sealed
        ? { revision: sealed.revision, status: sealed.status, inputHash: sealed.inputHash, budget: JSON.parse(sealed.budgetJson) }
        : null,
    }, { status: 201 });
  } catch (error) {
    // A thread we minted for a run that never materialised would sit in the
    // sidebar forever; drop it before surfacing the failure.
    if (createdThreadId) await prisma.conversation.deleteMany({ where: { id: createdThreadId, userId } }).catch(() => {});
    if (error instanceof Error && /^funding_/.test(error.message)) return NextResponse.json({ error: error.message }, { status: 503 });
    if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002") {
      const raced = await prisma.agentRun.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey } } });
      if (raced) {
        const revision = await prisma.agentPlanRevision.findFirst({ where: { runId: raced.id }, orderBy: { revision: "desc" } });
        return NextResponse.json({ run: raced, conversationId: raced.conversationId, planRevision: revision, idempotentReplay: true });
      }
    }
    if (error instanceof Error && /^(plan_|runtime_preflight|scientific_review)/.test(error.message)) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    throw error;
  }
}
