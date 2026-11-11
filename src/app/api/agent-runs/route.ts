import { insertNewFundingOrigin } from "@/lib/agent/runtime/runtime-funding-origin";
import { resolveFundingContext } from "@/lib/agent/runtime/runtime-funding-context";
import { insertNewRunProvenance } from "@/lib/agent/runtime/runtime-execution-provenance";
import { closeGrantSql } from "@/lib/agent/runtime/runtime-billing-close-guard";
import { NextResponse } from "next/server";
import { runMaxToolCalls } from "@/lib/agent/loop-budget";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";
import { randomUUID } from "node:crypto";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { AGENT_ENGINE_VERSION, appendRunEvent, hashPlanInputs } from "@/lib/agent/runtime/store";
import { runtimeCostCeiling } from "@/lib/agent/runtime/billing";
import { freezeRuntimeSubmission, reviewRuntimePlan } from "@/lib/agent/runtime/preflight";
import { readReviewedSequence } from "@/lib/agent/runtime/reviewed-input";
import { approveRunAndQueue, type RunBudget } from "@/lib/agent/runtime/approval-dispatch";
import { maintenanceBlocked } from "@/lib/runtime/maintenance-http";
import { assertProConcurrency, assertProDailyUsage, ProLimitError } from "@/lib/billing/pro-subscription";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  const url = new URL(req.url);
  const projectId = url.searchParams.get("projectId") || undefined;
  const takeParam = Number(url.searchParams.get("take") ?? 30);
  const take = Number.isSafeInteger(takeParam) ? Math.max(1, Math.min(100, takeParam)) : 30;
  const cursorId = url.searchParams.get("cursor") || undefined;
  const where = { userId, ...(projectId ? { projectId } : {}) };
  if (cursorId && !(await prisma.agentRun.findFirst({ where: { ...where, id: cursorId }, select: { id: true } }))) {
    return NextResponse.json({ error: "cursor_not_found" }, { status: 400 });
  }
  const runs = await prisma.agentRun.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: take + 1, ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}) });
  const hasMore = runs.length > take;
  if (hasMore) runs.pop();
  return NextResponse.json({ runs, nextCursor: hasMore ? runs.at(-1)?.id ?? null : null });
}

export async function POST(req: Request) {
  const blocked = maintenanceBlocked("agent-runs");
  if (blocked) return blocked;
  const userId = await requireLinkedUser(req);
  if (userId instanceof Response) return userId;
  let body: { projectId?: unknown; planId?: unknown; conversationId?: unknown; idempotencyKey?: unknown; expectedInputHash?: unknown; reviewedMaxCostFen?: unknown };
  try { body = await req.json() as typeof body; } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  if (typeof body.projectId !== "string" || typeof body.planId !== "string" || typeof body.idempotencyKey !== "string" || body.idempotencyKey.length < 8 || body.idempotencyKey.length > 160) {
    return NextResponse.json({ error: "projectId, planId and idempotencyKey are required" }, { status: 400 });
  }
  const { expectedInputHash, reviewedMaxCostFen } = body;
  const requiresReview = expectedInputHash !== undefined || reviewedMaxCostFen !== undefined;
  if (requiresReview && (typeof expectedInputHash !== "string" || !/^[a-f0-9]{64}$/.test(expectedInputHash)
    || typeof reviewedMaxCostFen !== "number" || !Number.isSafeInteger(reviewedMaxCostFen) || reviewedMaxCostFen < 0)) {
    return NextResponse.json({ error: "invalid_review_binding" }, { status: 400 });
  }
  const checkReview = (inputHash: string, budget: RunBudget) => {
    if (!requiresReview) return;
    if (inputHash !== expectedInputHash) return NextResponse.json({ error: "plan_inputs_changed" }, { status: 409 });
    if (typeof reviewedMaxCostFen !== "number" || !Number.isSafeInteger(budget.maxCostFen) || budget.maxCostFen > reviewedMaxCostFen) {
      return NextResponse.json({ error: "a1_budget_requires_new_review" }, { status: 409 });
    }
  };
  const prior = await prisma.agentRun.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey: body.idempotencyKey } } });
  if (prior) {
    if (prior.projectId !== body.projectId || prior.planId !== body.planId || (typeof body.conversationId === "string" && prior.conversationId !== body.conversationId)) return NextResponse.json({ error: "idempotency_key_conflict" }, { status: 409 });
    if (requiresReview) {
      const reviewError = checkReview(prior.inputHash, JSON.parse(prior.budgetJson) as RunBudget);
      if (reviewError) return reviewError;
    }
    // Biomni retries an unapproved run instead of replaying a dead one: a
    // transient approval/funding failure must not leave the caller polling a
    // run that no plan card will ever approve. The idempotency key still
    // guarantees this cannot create or fund a second run.
    if (!requiresReview && a1GateMode() === "biomni" && prior.status === "waiting_for_approval") {
      const priorBudget = JSON.parse(prior.budgetJson) as RunBudget;
      const retried = await approveRunAndQueue({ request: req, runId: prior.id, inputHash: prior.inputHash, budget: priorBudget });
      if (!retried.ok) return NextResponse.json(retried.data, { status: retried.status });
      return NextResponse.json({ run: retried.run, idempotentReplay: true });
    }
    return NextResponse.json({ run: prior, idempotentReplay: true });
  }
  const project = await prisma.project.findFirst({ where: { id: body.projectId, userId }, select: { id: true } });
  if (!project) return NextResponse.json({ error: "project_not_found" }, { status: 404 });
  const plan = await prisma.analysisPlan.findFirst({ where: { id: body.planId, userId, projectId: project.id } });
  if (!plan) return NextResponse.json({ error: "plan_not_found" }, { status: 404 });
  if (plan.status !== "locked") return NextResponse.json({ error: "plan_requires_lock", planStatus: plan.status }, { status: 409 });
  try {
    await assertProDailyUsage(userId);
    await assertProConcurrency(userId);
  } catch (error) {
    if (error instanceof ProLimitError) {
      return NextResponse.json(
        { error: error.code, message: error.message, ...error.details },
        { status: 429 },
      );
    }
    throw error;
  }
  if (typeof body.conversationId === "string") {
    const conversation = await prisma.conversation.findFirst({ where: { id: body.conversationId, userId, projectId: project.id }, select: { id: true } });
    if (!conversation) return NextResponse.json({ error: "conversation_not_found" }, { status: 404 });
  }
  let inputHash: string;
  let params: Record<string, unknown>;
  try {
    inputHash = await hashPlanInputs(plan);
    params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "plan_invalid" }, { status: 409 });
  }
  const budget: RunBudget = { cpuSeconds: plan.cpus * plan.timeSec, memoryMb: plan.memMb, maxToolCalls: runMaxToolCalls(), maxCostFen: runtimeCostCeiling(plan) };
  const reviewError = checkReview(inputHash, budget);
  if (reviewError) return reviewError;
  const runId = randomUUID();
  let submissionBundle: ReturnType<typeof freezeRuntimeSubmission>;
  let scientificReview: ReturnType<typeof reviewRuntimePlan>;
  try {
    submissionBundle = freezeRuntimeSubmission(params);
    scientificReview = reviewRuntimePlan(params);
    if (params.execution === "reviewed-upstream-tool") await readReviewedSequence({ userId, projectId: project.id, params });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "runtime_preflight_failed" }, { status: 409 }); }
  try {
    const run = await prisma.$transaction(async (tx) => {
      const created = await tx.agentRun.create({ data: {
        id: runId, userId, projectId: project.id,
        conversationId: typeof body.conversationId === "string" ? body.conversationId : plan.conversationId,
        planId: plan.id, status: "waiting_for_approval", engineVersion: AGENT_ENGINE_VERSION,
        idempotencyKey: body.idempotencyKey as string, inputHash, budgetJson: JSON.stringify(budget),
      } });
      await insertNewRunProvenance(closeGrantSql(tx),created);
      const funding = await resolveFundingContext({runId:created.id,userId:created.userId,projectId:created.projectId}, closeGrantSql(tx).query);
      await insertNewFundingOrigin(closeGrantSql(tx),{runId:created.id,jobId:`ar_${created.id}`,userId:created.userId,projectId:created.projectId,epochId:funding.epochId},funding.options);
      await tx.agentPlanRevision.create({ data: {
        id: randomUUID(), runId, revision: 1, status: "awaiting_approval",
        planJson: JSON.stringify({
          planId: plan.id, pipelineId: plan.pipelineId, params, cpus: plan.cpus, memMb: plan.memMb,
          timeSec: plan.timeSec, estimateFen: plan.estimateFen, sampleCount: plan.sampleCount, submissionBundle, scientificReview,
          ...(requiresReview ? { requiresExplicitApproval: true } : {}),
        }),
        inputHash, budgetJson: JSON.stringify(budget),
      } });
      return created;
    });
    await appendRunEvent(run.id, "plan_review", { revision: 1, status: "awaiting_approval", inputHash, budget });
    // A task-card review always goes through the explicit approval route.
    if (!requiresReview && a1GateMode() === "biomni") {
      const approved = await approveRunAndQueue({ request: req, runId: run.id, inputHash, budget });
      if (!approved.ok) return NextResponse.json(approved.data, { status: approved.status });
      return NextResponse.json({ run: approved.run, planRevision: { revision: 1, status: "approved", inputHash, budget, scientificReview } }, { status: 201 });
    }
    return NextResponse.json({ run, planRevision: { revision: 1, status: "awaiting_approval", inputHash, budget, scientificReview } }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && /^funding_/.test(error.message)) return NextResponse.json({error:error.message},{status:503});
    if (error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "P2002") {
      const raced = await prisma.agentRun.findUnique({ where: { userId_idempotencyKey: { userId, idempotencyKey: body.idempotencyKey } } });
      if (raced) {
        if (raced.projectId !== body.projectId || raced.planId !== body.planId || (typeof body.conversationId === "string" && raced.conversationId !== body.conversationId)) return NextResponse.json({ error: "idempotency_key_conflict" }, { status: 409 });
        if (requiresReview) {
          const reviewError = checkReview(raced.inputHash, JSON.parse(raced.budgetJson) as RunBudget);
          if (reviewError) return reviewError;
        }
        return NextResponse.json({ run: raced, idempotentReplay: true });
      }
    }
    throw error;
  }
}
