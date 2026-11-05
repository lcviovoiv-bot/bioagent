import { a1ProposalParams, isConversationPlan } from "@/lib/agent/runtime/a1-proposal";
import { prisma } from "@/lib/db";
import { summarizePlan } from "@/lib/plan/summary";

export class PlanLockError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "PlanLockError";
    this.status = status;
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonical(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function compatibleLockedPlan(current: NonNullable<Awaited<ReturnType<typeof prisma.analysisPlan.findUnique>>>, original: typeof current, expectedParams: Record<string, unknown>) {
  if (current.userId !== original.userId || current.projectId !== original.projectId || current.conversationId !== original.conversationId ||
      current.pipelineId !== original.pipelineId || current.cpus !== original.cpus || current.memMb !== original.memMb ||
      current.timeSec !== original.timeSec || current.estimateFen !== original.estimateFen || current.sampleCount !== original.sampleCount ||
      !["locked", "confirmed"].includes(current.status)) return false;
  try {
    const currentParams = JSON.parse(current.paramsJson || "{}") as Record<string, unknown>;
    delete currentParams.lockedSummary;
    delete currentParams.planLocked;
    delete expectedParams.lockedSummary;
    delete expectedParams.planLocked;
    return canonical(currentParams) === canonical(expectedParams);
  } catch { return false; }
}

/**
 * Lock a drafted plan from chat.
 *
 * BioMaster writes PLAN.yaml and asks once before the step loop. Here the chat
 * lock is that acceptance of the plan text: it pins steps, tools, and the
 * estimate onto the plan for the right-hand task card. It does not freeze
 * credits and does not call an HPC adapter.
 */
export async function lockChatPlan(planId: string, userId: string) {
  const plan = await prisma.analysisPlan.findFirst({ where: { id: planId, userId } });
  if (!plan) throw new PlanLockError("计划不存在", 404);
  let params: Record<string, unknown>;
  try { params = JSON.parse(plan.paramsJson || "{}"); } catch { throw new PlanLockError("plan_params_invalid", 409); }
  if (!params || typeof params !== "object" || Array.isArray(params)) throw new PlanLockError("plan_params_invalid", 409);
  const chatPlan = await isConversationPlan(plan, params);
  const upgrade = chatPlan && params.execution !== "a1" && params.execution !== "reviewed-upstream-tool";
  if (plan.status === "locked" && !upgrade) return plan;
  if (plan.status !== "draft" && plan.status !== "locked") {
    throw new PlanLockError("只有草稿计划可以锁定", 409);
  }

  if (upgrade) {
    if (await prisma.agentRun.count({ where: { planId } }) || await prisma.job.count({ where: { planId } })) throw new PlanLockError("旧计划已有运行记录，请重新生成 A1 计划。", 409);
    params = a1ProposalParams(params, `执行科研计划 ${plan.pipelineId}`);
  }
  const summary = {
    ...summarizePlan(plan),
    lockedAt: new Date().toISOString(),
  };
  const expectedParams = { ...params, lockedSummary: summary, planLocked: true };
  const changed = await prisma.analysisPlan.updateMany({
    where: {
      id: plan.id,
      userId: plan.userId,
      projectId: plan.projectId,
      conversationId: plan.conversationId,
      status: plan.status,
      paramsJson: plan.paramsJson,
      pipelineId: plan.pipelineId,
      cpus: plan.cpus,
      memMb: plan.memMb,
      timeSec: plan.timeSec,
      estimateFen: plan.estimateFen,
      sampleCount: plan.sampleCount,
    },
    data: {
      status: "locked",
      // Stay before the confirm gate. workflowStage "confirm" is the billing/submit gate.
      workflowStage: plan.workflowStage === "revise_draft" ? "revise_draft" : "plan",
      paramsJson: JSON.stringify(expectedParams),
    },
  });
  if (changed.count === 1) {
    return prisma.analysisPlan.findFirstOrThrow({ where: { id: plan.id, userId: plan.userId, projectId: plan.projectId } });
  }
  const current = await prisma.analysisPlan.findUnique({ where: { id: plan.id } });
  if (current && compatibleLockedPlan(current, plan, expectedParams)) return current;
  throw new PlanLockError("计划在锁定期间发生变化，请刷新后重新审阅。", 409);
}
