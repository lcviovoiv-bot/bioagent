import { prisma } from "@/lib/db";
import { summarizePlan } from "@/lib/plan/summary";
import { lockChatPlan } from "@/lib/plan/lock";
import { startChatPlan } from "@/lib/agent/chat-autostart";
import { creditsFromFen } from "@/lib/money";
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
  /** True only when this turn's call newly froze and submitted. */
  approved: boolean;
  plan: PlanRow | null;
  steps: string[];
  job: { id: string; status: string; logTail: string } | null;
  run?: { id: string; status: string } | null;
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

/**
 * Apply the plan command in this turn.
 *
 * Both verbs are conversational and both act immediately: 「锁定」pins the plan,
 * 「开始执行」locks it if needed and submits it. Submission is the same
 * `startChatPlan` path the draft-time auto-start uses, so a spoken start and an
 * automatic start cannot diverge in billing or idempotency.
 */
export async function applyPlanUtterance(input: {
  query: string;
  userId: string;
  conversationId: string;
  planId?: string;
  /** Required to submit: it carries the session and wallet authority. */
  billingRequest?: Request;
}): Promise<PlanUtteranceOutcome | null> {
  const kind: PlanUtteranceKind | null = classifyPlanUtterance(input.query);
  if (!kind) return null;

  const plan = await findPlanInContext(input.userId, input.conversationId, input.planId);
  if (kind === "lock") return lockFromUtterance(plan, input.userId);
  return startFromUtterance(plan, input);
}

async function lockFromUtterance(plan: PlanRow | null, userId: string): Promise<PlanUtteranceOutcome> {
  if (!plan) {
    return { reply: PLAN_UTTERANCE_COPY.lockNoPlan, approved: false, plan: null, steps: [], job: null };
  }
  if (plan.status === "confirmed") {
    return {
      reply: PLAN_UTTERANCE_COPY.alreadyStarted,
      approved: false,
      plan,
      steps: stepsOf(plan),
      job: null,
    };
  }
  if (plan.status === "confirming") {
    return { reply: PLAN_UTTERANCE_COPY.starting, approved: false, plan, steps: stepsOf(plan), job: null };
  }
  if (plan.status !== "draft" && plan.status !== "locked") {
    return {
      reply: `当前计划状态是「${plan.status}」，不能再锁定。`,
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

async function startFromUtterance(
  found: PlanRow | null,
  input: { userId: string; billingRequest?: Request },
): Promise<PlanUtteranceOutcome> {
  if (!found) {
    return { reply: PLAN_UTTERANCE_COPY.startNoPlan, approved: false, plan: null, steps: [], job: null };
  }
  if (found.status === "confirmed" || found.status === "confirming") {
    return {
      reply: found.status === "confirming" ? PLAN_UTTERANCE_COPY.starting : PLAN_UTTERANCE_COPY.alreadyStarted,
      approved: false,
      plan: found,
      steps: stepsOf(found),
      job: null,
    };
  }
  if (!input.billingRequest) {
    return {
      reply: PLAN_UTTERANCE_COPY.startUnavailable,
      approved: false,
      plan: found,
      steps: stepsOf(found),
      job: null,
    };
  }
  const outcome = await startChatPlan({
    planId: found.id,
    userId: input.userId,
    req: input.billingRequest,
  });
  const refreshed = await prisma.analysisPlan.findFirst({ where: { id: found.id, userId: input.userId } });
  const row = refreshed ? asPlanRow(refreshed) : found;
  if (!outcome.ok) {
    return {
      reply: `计划已保存，但没有开始执行：${outcome.reason ?? "原因未知"}`,
      approved: false,
      plan: row,
      steps: stepsOf(row),
      job: null,
    };
  }
  return {
    reply: `已提交执行，预冻结 ${creditsFromFen(found.estimateFen)} 积分${outcome.runId ? `（运行 ${outcome.runId}）` : ""}，完成后多退少补。`,
    approved: true,
    plan: row,
    steps: stepsOf(row),
    job: null,
    run: outcome.runId ? { id: outcome.runId, status: outcome.status } : null,
  };
}
