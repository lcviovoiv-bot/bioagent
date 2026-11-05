import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { lockChatPlan } from "@/lib/plan/lock";
import { confirmA1ChatPlan } from "./chat-confirm";

export type ConversationTaskPlan = {
  id: string;
  userId: string;
  projectId: string;
  conversationId: string | null;
  pipelineId: string;
  paramsJson: string;
  cpus: number;
  memMb: number;
  timeSec: number;
  estimateFen: number;
  sampleCount: number;
  status: string;
};

export type ConversationTaskStartResult = {
  plan: ConversationTaskPlan | null;
  state: "needs_review" | "queued" | "running" | "completed" | "blocked";
  reason?: string;
  run?: unknown;
  job?: unknown;
  runId?: string;
  jobId?: string;
  jobStatus?: string;
  logTail?: string;
  scientificReview?: unknown;
};

export type ConversationTaskStartInput = {
  request?: Request;
  planId: string;
  userId: string;
  projectId: string;
  conversationId: string;
  turnKey: string;
  planMode: boolean;
  acknowledgedWarnings?: unknown;
};

type ConfirmReply = { ok: boolean; status: number; body: Record<string, unknown> };
type ExistingTask = { planId: string; projectId: string; conversationId: string | null; run: { id: string; status: string; errorCode: string | null }; job?: { id: string; status: string; logTail: string } | null };
type Input = ConversationTaskStartInput;

export type ConversationTaskStartDependencies = {
  authenticate(request: Request): Promise<string | null>;
  load(input: Pick<Input, "planId" | "userId" | "projectId" | "conversationId">): Promise<{
    projectExists: boolean;
    conversationExists: boolean;
    plan: ConversationTaskPlan | null;
  }>;
  lock(planId: string, userId: string): Promise<ConversationTaskPlan>;
  persistWorkflowMarker(plan: ConversationTaskPlan, planMode: boolean): Promise<ConversationTaskPlan>;
  findExisting(idempotencyKey: string, plan: ConversationTaskPlan): Promise<ExistingTask | null>;
  confirm(request: Request, plan: ConversationTaskPlan, acknowledgedWarnings: unknown, idempotencyKey: string): Promise<ConfirmReply>;
};

const dependencies: ConversationTaskStartDependencies = {
  async authenticate(request) {
    const userId = await requireLinkedUser(request);
    return typeof userId === "string" ? userId : null;
  },
  async load(input) {
    const [project, conversation, plan] = await Promise.all([
      prisma.project.findFirst({ where: { id: input.projectId, userId: input.userId }, select: { id: true } }),
      prisma.conversation.findFirst({ where: { id: input.conversationId, userId: input.userId, projectId: input.projectId }, select: { id: true } }),
      prisma.analysisPlan.findFirst({ where: { id: input.planId, userId: input.userId, projectId: input.projectId, conversationId: input.conversationId } }),
    ]);
    return { projectExists: Boolean(project), conversationExists: Boolean(conversation), plan };
  },
  lock: (planId, userId) => lockChatPlan(planId, userId),
  async persistWorkflowMarker(plan, planMode) {
    const params = JSON.parse(plan.paramsJson || "{}") as Record<string, unknown>;
    if (plan.status !== "draft") {
      if (params.taskWorkflow !== "biomni" || params.planMode !== planMode) throw new Error("conversation_task_workflow_binding_changed");
      return plan;
    }
    const paramsJson = JSON.stringify({ ...params, taskWorkflow: "biomni", planMode });
    const changed = await prisma.analysisPlan.updateMany({
      where: {
        id: plan.id,
        userId: plan.userId,
        projectId: plan.projectId,
        conversationId: plan.conversationId,
        status: "draft",
        paramsJson: plan.paramsJson,
        pipelineId: plan.pipelineId,
        cpus: plan.cpus,
        memMb: plan.memMb,
        timeSec: plan.timeSec,
        estimateFen: plan.estimateFen,
        sampleCount: plan.sampleCount,
      },
      data: { paramsJson },
    });
    if (changed.count !== 1) throw new Error("conversation_task_plan_changed_before_lock");
    return { ...plan, paramsJson };
  },
  async findExisting(key, plan) {
    const run = await prisma.agentRun.findUnique({ where: { userId_idempotencyKey: { userId: plan.userId, idempotencyKey: key } } });
    if (!run) {
      const otherRun = await prisma.agentRun.findFirst({ where: { userId: plan.userId, planId: plan.id }, select: { id: true } });
      if (otherRun) throw new Error("biomni_task_already_started_with_legacy_key");
      return null;
    }
    if (run.planId !== plan.id || run.projectId !== plan.projectId || run.conversationId !== plan.conversationId) throw new Error("biomni_idempotency_key_conflict");
    const job = run.billingJobId
      ? await prisma.job.findFirst({ where: { id: run.billingJobId, userId: plan.userId, projectId: plan.projectId, adapter: "agent-runtime" }, select: { id: true, status: true, logTail: true } })
      : null;
    return { planId: run.planId || "", projectId: run.projectId, conversationId: run.conversationId, run: { id: run.id, status: run.status, errorCode: run.errorCode }, job };
  },
  async confirm(request, plan, acknowledgedWarnings, idempotencyKey) {
    const response = await confirmA1ChatPlan(request, plan, {
      conversationId: plan.conversationId ?? undefined,
      acknowledgedWarnings,
    }, { idempotencyKey });
    let body: Record<string, unknown> = {};
    try { body = await response.json() as Record<string, unknown>; } catch { /* preserve HTTP status as the reason */ }
    return { ok: response.ok, status: response.status, body };
  },
};

function blocked(plan: ConversationTaskPlan | null, reason: string): ConversationTaskStartResult {
  return { plan, state: "blocked", reason };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function sameLockedPlan(expected: ConversationTaskPlan, locked: ConversationTaskPlan): boolean {
  if (locked.id !== expected.id || locked.userId !== expected.userId || locked.projectId !== expected.projectId ||
      locked.conversationId !== expected.conversationId || locked.pipelineId !== expected.pipelineId ||
      locked.cpus !== expected.cpus || locked.memMb !== expected.memMb || locked.timeSec !== expected.timeSec ||
      locked.estimateFen !== expected.estimateFen || locked.sampleCount !== expected.sampleCount || locked.status !== "locked") return false;
  try {
    const expectedParams = JSON.parse(expected.paramsJson) as Record<string, unknown>;
    const lockedParams = JSON.parse(locked.paramsJson) as Record<string, unknown>;
    delete lockedParams.lockedSummary;
    delete lockedParams.planLocked;
    return canonical(expectedParams) === canonical(lockedParams);
  } catch { return false; }
}

export function createConversationTaskStarter(deps: ConversationTaskStartDependencies = dependencies) {
  return async function start(input: Input): Promise<ConversationTaskStartResult> {
    const request = input.request;
    if (!request) return blocked(null, "authenticated_request_required");
    if (!input.planId || !input.userId || !input.projectId || !input.conversationId ||
        !/^[A-Za-z0-9._:-]{1,120}$/.test(input.turnKey)) {
      return blocked(null, "conversation_task_binding_invalid");
    }
    const authenticatedUserId = await deps.authenticate(request);
    if (!authenticatedUserId || authenticatedUserId !== input.userId) return blocked(null, "authentication_owner_mismatch");

    const owned = await deps.load(input);
    if (!owned.projectExists || !owned.conversationExists || !owned.plan) return blocked(null, "conversation_task_owner_or_binding_invalid");
    let plan = owned.plan;
    if (plan.userId !== input.userId || plan.projectId !== input.projectId || plan.conversationId !== input.conversationId) {
      return blocked(plan, "conversation_task_owner_or_binding_invalid");
    }
    let params: Record<string, unknown>;
    try { params = JSON.parse(plan.paramsJson) as Record<string, unknown>; }
    catch { return blocked(plan, "plan_params_invalid"); }
    if (!params || typeof params !== "object" || Array.isArray(params) || params.execution !== "a1") {
      return blocked(plan, "a1_plan_required");
    }
    if (!Number.isSafeInteger(plan.estimateFen) || plan.estimateFen <= 0 ||
        !Number.isSafeInteger(plan.cpus) || plan.cpus <= 0 || !Number.isSafeInteger(plan.memMb) || plan.memMb <= 0 ||
        !Number.isSafeInteger(plan.timeSec) || plan.timeSec <= 0 || !Number.isSafeInteger(plan.sampleCount) || plan.sampleCount <= 0) {
      return blocked(plan, "plan_cost_or_resources_unknown");
    }

    try {
      plan = await deps.persistWorkflowMarker(plan, input.planMode);
      const key = `biomni-task:${plan.id}`;
      const prior = await deps.findExisting(key, plan);
      if (prior) {
        if (prior.planId !== plan.id || prior.projectId !== plan.projectId || prior.conversationId !== plan.conversationId) {
          return blocked(plan, "biomni_idempotency_key_conflict");
        }
        const state = prior.run.status === "completed" ? "completed"
          : prior.run.status === "running" ? "running"
            : prior.run.status === "queued" ? "queued"
              : prior.run.status === "waiting_for_approval" ? "needs_review" : "blocked";
        return {
          plan,
          state,
          ...(state === "blocked" ? { reason: prior.run.errorCode || prior.run.status } : {}),
          run: prior.run,
          runId: prior.run.id,
          ...(prior.job ? { job: prior.job, jobId: prior.job.id, jobStatus: prior.job.status, logTail: prior.job.logTail } : {}),
        };
      }
      const expectedLockedPlan = plan;
      plan = await deps.lock(plan.id, input.userId);
      if (!sameLockedPlan(expectedLockedPlan, plan)) return blocked(plan, "conversation_task_plan_changed_during_lock");
    } catch (error) {
      return blocked(plan, error instanceof Error ? error.message : "plan_lock_failed");
    }
    if (input.planMode) return { plan, state: "needs_review" };

    let reply: ConfirmReply;
    try {
      reply = await deps.confirm(request, plan, input.acknowledgedWarnings ?? [], `biomni-task:${plan.id}`);
    } catch (error) {
      return { plan, state: "blocked", reason: error instanceof Error ? error.message : "runtime_start_failed" };
    }
    if (!reply.ok) {
      const run = reply.body.run as { id?: string; status?: string } | undefined;
      const reason = String(reply.body.code || reply.body.error || `runtime_start_http_${reply.status}`);
      const needsReview = run?.status === "waiting_for_approval" || run?.status === "awaiting_approval" ||
        reason === "a1_run_requires_review" || reason === "a1_locked_inputs_required" ||
        reason === "a1_budget_requires_new_review" || reason === "scientific_review_required";
      if (needsReview) {
        return {
          plan,
          state: "needs_review",
          reason,
          ...(run ? { run, runId: run.id } : {}),
          ...(reply.body.scientificReview ? { scientificReview: reply.body.scientificReview } : {}),
        };
      }
      return {
        plan,
        state: "blocked",
        reason,
        ...(run ? { run, runId: run.id } : {}),
        ...(reply.body.scientificReview ? { scientificReview: reply.body.scientificReview } : {}),
      };
    }
    const run = reply.body.run as { id?: string; status?: string } | undefined;
    const job = reply.body.job as { id?: string; status?: string; logTail?: string } | undefined;
    const knownStates = ["queued", "running", "completed"];
    if (!run?.id || !run.status || !knownStates.includes(run.status) || !job?.id || !job.status || !knownStates.includes(job.status)) {
      return {
        plan,
        state: "blocked",
        reason: "runtime_start_response_incomplete",
        ...(run?.id ? { run, runId: run.id } : {}),
        ...(job?.id ? { job, jobId: job.id } : {}),
      };
    }
    const state: ConversationTaskStartResult["state"] = run.status === "completed" ? "completed"
      : run.status === "running" ? "running" : "queued";
    return {
      plan,
      state,
      ...(run ? { run, runId: run.id } : {}),
      ...(job ? { job, jobId: job.id, jobStatus: job.status, logTail: job.logTail } : {}),
    };
  };
}

export const startConversationTask = createConversationTaskStarter();
