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
  const next = await prisma.analysisPlan.update({
    where: { id: plan.id },
    data: {
      status: "locked",
      // Stay before the confirm gate. workflowStage "confirm" is the billing/submit gate.
      workflowStage: plan.workflowStage === "revise_draft" ? "revise_draft" : "plan",
      paramsJson: JSON.stringify({ ...params, lockedSummary: summary, planLocked: true }),
    },
  });
  return next;
}
