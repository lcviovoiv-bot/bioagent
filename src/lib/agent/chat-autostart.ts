import { prisma } from "@/lib/db";
import { lockChatPlan } from "@/lib/plan/lock";
import { a1GateMode } from "@/lib/agent/a1/gate-mode";
import { approveRunAndQueue, type RunBudget } from "@/lib/agent/runtime/approval-dispatch";

/**
 * Biomni-style plan start.
 *
 * Biomni's A1 agent has no approval step: the plan it writes is immediately
 * executed in the REPL and the observation feeds the next round. BioAgent keeps
 * the ledger (pre-freeze, refund, audit), so "no approval" here means the
 * *conversation* performs the lock + approve + submit instead of asking the
 * user to find a task card: drafting a plan starts it in the same turn.
 *
 * The billing path is unchanged — this calls the same `confirmA1ChatPlan`
 * (create AgentRun → approve revision → freeze) that the task card used.
 */

export type PlanStartOutcome = {
  planId: string;
  pipelineId: string;
  ok: boolean;
  /** Plan status after the attempt: confirmed / locked (failed) / missing. */
  status: string;
  runId?: string;
  jobId?: string;
  /** One-line, user-facing reason when the plan did not start. */
  reason?: string;
  needFen?: number;
  availableFen?: number;
};

function messageOf(data: unknown): string {
  if (data && typeof data === "object" && "error" in data && typeof (data as { error?: unknown }).error === "string") {
    return (data as { error: string }).error.trim();
  }
  return "";
}

/** Turn a route error into something a researcher can act on. */
function explain(status: number, data: unknown): string {
  const raw = messageOf(data);
  if (status === 402) {
    const needFen = Number((data as { needFen?: unknown })?.needFen ?? 0);
    const availableFen = Number((data as { availableFen?: unknown })?.availableFen ?? 0);
    const need = Number.isFinite(needFen) ? (needFen / 100).toFixed(2) : "?";
    const have = Number.isFinite(availableFen) ? (availableFen / 100).toFixed(2) : "?";
    return `积分不足：本次需要 ${need} 积分，当前可用 ${have} 积分。充值后回复「开始执行」即可重试。`;
  }
  switch (raw) {
    case "a1_adapter_unconfigured":
    case "a1_adapter_requires_https":
      return "执行环境未就绪（A1 worker 未配置或地址不合规），计划已保存，配置好后回复「开始执行」即可提交。";
    case "scientific_review_required":
      return "科学审查要求先确认警告项，计划已保存但未提交。请让分析条件更明确后重试。";
    case "plan_inputs_changed":
    case "approved_snapshot_changed":
    case "approved_plan_unavailable":
      return "计划输入在提交前发生变化，已阻止本次提交。请重新起草计划。";
    case "runtime_financial_binding_required":
      return "计费账户绑定失败，本次未提交也未冻结积分。";
    case "a1_locked_inputs_required":
    case "a1_plan_requires_relock":
      return "这份计划绑定的是旧分析通道，需要重新起草为官方 A1 计划。";
    default:
      return raw ? `提交未成功：${raw}` : "提交未成功，请稍后重试。";
  }
}

/**
 * Lock (if still a draft) and submit one chat plan for execution.
 *
 * Idempotent: a plan already confirmed returns its prior run without a second
 * freeze, because `confirmA1ChatPlan` reuses the `chat-a1:<planId>` run.
 */
export async function startChatPlan(input: {
  planId: string;
  userId: string;
  req: Request;
  conversationId?: string | null;
}): Promise<PlanStartOutcome> {
  const existing = await prisma.analysisPlan.findFirst({ where: { id: input.planId, userId: input.userId } });
  if (!existing) {
    return { planId: input.planId, pipelineId: "", ok: false, status: "missing", reason: "计划不存在或无权访问。" };
  }
  const base = { planId: existing.id, pipelineId: existing.pipelineId };
  if (existing.status === "confirmed" || existing.status === "confirming") {
    // "Confirmed" is a plan flag, not proof that an execution exists. A plan can
    // carry it after a crash between the plan write and the run write, so the
    // caller must never report "已提交执行" on the flag alone: that would freeze
    // the user's credits in text only and leave them with no run to watch.
    const run = await prisma.agentRun.findFirst({
      where: { planId: existing.id, userId: input.userId },
      select: { id: true, status: true, billingJobId: true, inputHash: true, budgetJson: true },
    });
    if (!run) {
      return {
        ...base,
        ok: false,
        status: existing.status,
        reason: "计划已标记为提交，但找不到对应的执行记录；本次没有产生新的冻结，请重试或联系运营核对。",
      };
    }
    if (!(a1GateMode() === "biomni" && run.status === "waiting_for_approval" && !run.billingJobId)) {
      return { ...base, ok: true, status: existing.status, runId: run.id, jobId: run.billingJobId ?? undefined };
    }
    // Biomni has no plan card to click, so an unapproved + unfunded run under a
    // confirmed flag is a dead end unless this turn repairs it. Nothing was
    // approved or frozen (no billing job), so restoring the pre-submit flag is
    // safe, and driving the SAME run through the versioned approval path cannot
    // create or freeze a second one.
    const repaired = await prisma.analysisPlan.updateMany({
      where: { id: existing.id, userId: input.userId, status: { in: ["confirmed", "confirming"] } },
      data: { status: "locked" },
    });
    if (repaired.count !== 1) {
      return { ...base, ok: false, status: existing.status, reason: "计划状态在提交前发生变化，请重新起草计划。" };
    }
    const queued = await approveRunAndQueue({
      request: input.req,
      runId: run.id,
      inputHash: run.inputHash,
      budget: JSON.parse(run.budgetJson) as RunBudget,
    });
    if (!queued.ok) return { ...base, ok: false, status: "locked", reason: explain(queued.status, queued.data) };
    return { ...base, ok: true, status: queued.run.status, runId: run.id, jobId: queued.run.billingJobId ?? undefined };
  }

  let plan = existing;
  if (plan.status === "draft") {
    try {
      plan = await lockChatPlan(plan.id, input.userId);
    } catch (error) {
      return {
        ...base,
        ok: false,
        status: plan.status,
        reason: error instanceof Error ? `计划未能锁定：${error.message}` : "计划未能锁定。",
      };
    }
  }

  // Only the official A1 channel may be started from chat. A legacy/HPC plan
  // that lock did not upgrade must not be sent through the runtime handlers.
  let execution = "";
  try {
    const params = JSON.parse(plan.paramsJson || "{}") as { execution?: unknown };
    execution = typeof params.execution === "string" ? params.execution : "";
  } catch {
    return { ...base, ok: false, status: plan.status, reason: "计划参数损坏，无法提交。" };
  }
  if (execution !== "a1") {
    return {
      ...base,
      ok: false,
      status: plan.status,
      reason: "这份计划绑定的是旧分析通道，请重新起草为官方 A1 计划。",
    };
  }

  const { confirmA1ChatPlan } = await import("@/lib/agent/runtime/chat-confirm");
  // The submit path re-sends the request body through the runtime handlers.
  // Drop the chat turn's own framing so the new body length cannot disagree
  // with a copied content-length; the session cookie is what must survive.
  const headers = new Headers(input.req.headers);
  headers.delete("content-length");
  headers.delete("content-type");
  const submitRequest = new Request(input.req.url, { method: "POST", headers });
  let response: Response;
  try {
    response = await confirmA1ChatPlan(submitRequest, plan, {});
  } catch (error) {
    return {
      ...base,
      ok: false,
      status: plan.status,
      reason: error instanceof Error ? `提交失败：${error.message}` : "提交失败。",
    };
  }
  const data: unknown = await response.json().catch(() => ({}));
  if (!response.ok) {
    const refreshed = await prisma.analysisPlan.findFirst({ where: { id: plan.id }, select: { status: true } });
    return {
      ...base,
      ok: false,
      status: refreshed?.status ?? plan.status,
      reason: explain(response.status, data),
      ...(response.status === 402 && data && typeof data === "object"
        ? {
            needFen: Number((data as { needFen?: unknown }).needFen) || undefined,
            availableFen: Number((data as { availableFen?: unknown }).availableFen) || undefined,
          }
        : {}),
    };
  }
  const payload = data as { run?: { id?: string; status?: string }; job?: { id?: string } };
  if (!payload.run?.id) {
    // A 2xx without a run id is the same lie in a different place: nothing was
    // queued, so the turn must not claim it started.
    return {
      ...base,
      ok: false,
      status: payload.run?.status ?? plan.status,
      reason: "提交没有创建执行记录，本次未冻结积分，请重试。",
    };
  }
  return {
    ...base,
    ok: true,
    status: payload.run?.status ?? "queued",
    runId: payload.run?.id,
    jobId: payload.job?.id,
  };
}
