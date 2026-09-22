import { prisma } from "@/lib/db";
import { confirmAndSubmit } from "@/lib/hpc/jobs";
import { summarizePlan } from "@/lib/plan/summary";
import { lockChatPlan } from "@/lib/plan/lock";
import { CONFIRM_COPY } from "@/lib/plan/status";
import {
  PLAN_UTTERANCE_COPY,
  classifyPlanUtterance,
  type PlanUtteranceKind,
} from "@/lib/agent/plan-intent";

type PlanRow = {
  id: string;
  pipelineId: string;
  status: string;
  cpus: number;
  memMb: number;
  timeSec: number;
  sampleCount: number;
  estimateFen: number;
  paramsJson: string;
};

export type PlanUtteranceOutcome = {
  reply: string;
  /** True only when this turn's approve call newly froze and submitted. */
  approved: boolean;
  plan: PlanRow | null;
  steps: string[];
  job: { id: string; status: string; logTail: string } | null;
};

function stepsOf(plan: { pipelineId: string; estimateFen: number; paramsJson: string }): string[] {
  return summarizePlan(plan).steps.map((step) => step.label);
}

function asPlanRow(plan: PlanRow): PlanRow {
  return {
    id: plan.id,
    pipelineId: plan.pipelineId,
    status: plan.status,
    cpus: plan.cpus,
    memMb: plan.memMb,
    timeSec: plan.timeSec,
    sampleCount: plan.sampleCount,
    estimateFen: plan.estimateFen,
    paramsJson: plan.paramsJson,
  };
}

/** Latest plan card in this thread, if the client did not pass a focused id. */
export function planIdFromPayload(payload: string | null | undefined): string | null {
  try {
    const cards = (JSON.parse(payload || "{}") as { cards?: unknown }).cards;
    if (!Array.isArray(cards)) return null;
    for (let i = cards.length - 1; i >= 0; i--) {
      const card = cards[i] as { kind?: string; plan?: { id?: string } };
      if (card?.kind === "plan" && typeof card.plan?.id === "string" && card.plan.id) return card.plan.id;
    }
  } catch {
    return null;
  }
  return null;
}

export async function findPlanInContext(
  userId: string,
  conversationId: string,
  planId?: string,
): Promise<PlanRow | null> {
  if (planId) {
    const hinted = await prisma.analysisPlan.findFirst({ where: { id: planId, userId } });
    if (hinted) return asPlanRow(hinted);
  }
  const messages = await prisma.message.findMany({
    where: { conversationId, role: "assistant" },
    orderBy: { createdAt: "desc" },
    take: 12,
    select: { payload: true },
  });
  for (const message of messages) {
    const id = planIdFromPayload(message.payload);
    if (!id) continue;
    const plan = await prisma.analysisPlan.findFirst({ where: { id, userId } });
    if (plan) return asPlanRow(plan);
  }
  return null;
}

async function reload(planId: string, userId: string): Promise<PlanRow | null> {
  const plan = await prisma.analysisPlan.findFirst({ where: { id: planId, userId } });
  return plan ? asPlanRow(plan) : null;
}

/**
 * Apply 「确认计划」/「批准」to the plan in context.
 *
 * Lock uses `lockChatPlan` — the same function as `POST /api/plans/:id/lock`.
 * Approve uses `confirmAndSubmit` — the same function as `POST /api/plans/:id/confirm`
 * — and only after the plan is locked, so the freeze gate stays intact.
 */
export async function applyPlanUtterance(input: {
  query: string;
  userId: string;
  conversationId: string;
  planId?: string;
  billingRequest?: Request;
}): Promise<PlanUtteranceOutcome | null> {
  const kind: PlanUtteranceKind | null = classifyPlanUtterance(input.query);
  if (!kind) return null;

  const plan = await findPlanInContext(input.userId, input.conversationId, input.planId);
  if (kind === "lock") return lockFromUtterance(plan, input.userId);
  return approveFromUtterance(plan, input);
}

async function lockFromUtterance(plan: PlanRow | null, userId: string): Promise<PlanUtteranceOutcome> {
  if (!plan) {
    return { reply: PLAN_UTTERANCE_COPY.noPlan, approved: false, plan: null, steps: [], job: null };
  }
  if (plan.status === "confirmed") {
    return {
      reply: PLAN_UTTERANCE_COPY.alreadyApproved,
      approved: false,
      plan,
      steps: stepsOf(plan),
      job: null,
    };
  }
  if (plan.status === "confirming") {
    return { reply: PLAN_UTTERANCE_COPY.approving, approved: false, plan, steps: stepsOf(plan), job: null };
  }
  if (plan.status !== "draft" && plan.status !== "locked") {
    return {
      reply: `当前计划状态是「${plan.status}」，不能再锁定。请在右侧任务卡查看。`,
      approved: false,
      plan,
      steps: stepsOf(plan),
      job: null,
    };
  }
  const locked = await lockChatPlan(plan.id, userId);
  const row = asPlanRow(locked);
  return {
    reply: PLAN_UTTERANCE_COPY.locked,
    approved: false,
    plan: row,
    steps: stepsOf(row),
    job: null,
  };
}

async function approveFromUtterance(
  plan: PlanRow | null,
  input: { userId: string; conversationId: string; billingRequest?: Request },
): Promise<PlanUtteranceOutcome> {
  if (!plan) {
    return { reply: PLAN_UTTERANCE_COPY.approveNoPlan, approved: false, plan: null, steps: [], job: null };
  }
  if (plan.status === "draft") {
    return {
      reply: PLAN_UTTERANCE_COPY.approveNeedsLock,
      approved: false,
      plan,
      steps: stepsOf(plan),
      job: null,
    };
  }
  if (plan.status === "confirming") {
    return { reply: PLAN_UTTERANCE_COPY.approving, approved: false, plan, steps: stepsOf(plan), job: null };
  }
  if (plan.status !== "locked" && plan.status !== "confirmed") {
    return {
      reply: `当前计划状态是「${plan.status}」，不能批准。请在右侧任务卡查看。`,
      approved: false,
      plan,
      steps: stepsOf(plan),
      job: null,
    };
  }

  const already = plan.status === "confirmed";
  try {
    const job = await confirmAndSubmit(plan.id, input.userId, {
      conversationId: input.conversationId,
      billingRequest: input.billingRequest,
    });
    const fresh = (await reload(plan.id, input.userId)) ?? plan;
    return {
      reply: already ? PLAN_UTTERANCE_COPY.alreadyApproved : PLAN_UTTERANCE_COPY.approved,
      approved: !already,
      plan: fresh,
      steps: stepsOf(fresh),
      job: { id: job.id, status: job.status, logTail: job.logTail || "" },
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : "批准失败";
    if (/正在提交/.test(message)) {
      const fresh = (await reload(plan.id, input.userId)) ?? plan;
      return { reply: PLAN_UTTERANCE_COPY.approving, approved: false, plan: fresh, steps: stepsOf(fresh), job: null };
    }
    const fresh = (await reload(plan.id, input.userId)) ?? plan;
    return {
      reply: `未能批准：${message} 请在右侧任务卡点击「${CONFIRM_COPY.approveButton}」重试。`,
      approved: false,
      plan: fresh,
      steps: stepsOf(fresh),
      job: null,
    };
  }
}
