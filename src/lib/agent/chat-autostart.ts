import { prisma } from "@/lib/db";
import { approveRunAndQueue, type RunBudget } from "@/lib/agent/runtime/approval-dispatch";

/**
 * BioMNI-style plan start.
 *
 * BioMNI's A1 agent has no approval step: the plan it writes is immediately
 * executed in the REPL and the observation feeds the next round. BioAgent keeps
 * the ledger (pre-freeze, refund, audit), so "no approval" here means the
 * *conversation* performs the approval instead of asking the user to find a task
 * card: the turn that drafts the plan queues it.
 *
 * The run already exists — drafting sealed revision 1 with the request that
 * wrote it — so this drives that same run through the versioned approval
 * endpoint. It is not a second scheduler: the freeze, the input-hash binding,
 * the scientific review and the cancel fence all still run there.
 */

export type RunStartOutcome = {
  runId: string;
  ok: boolean;
  /** Run status after the attempt: queued / running / completed, or why not. */
  status: string;
  jobId?: string;
  /** One-line, user-facing reason when the run did not start. */
  reason?: string;
  needFen?: number;
  availableFen?: number;
};

/** A run in one of these states was already submitted; never submit it twice. */
const ALREADY_STARTED = new Set(["queued", "running", "completed"]);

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
    case "revision_not_approvable":
    case "revision_not_found":
      return "这次运行已经不能批准了（状态在提交前发生变化），请重新起草计划。";
    default:
      return raw ? `提交未成功：${raw}` : "提交未成功，请稍后重试。";
  }
}

/**
 * Approve revision 1 of a run the chat just drafted, and queue it.
 *
 * Idempotent: a run already queued returns its own status without a second
 * freeze, because the approval route refuses a run that is no longer
 * `waiting_for_approval`.
 */
export async function startChatRun(input: {
  runId: string;
  userId: string;
  req: Request;
  conversationId?: string | null;
}): Promise<RunStartOutcome> {
  const run = await prisma.agentRun.findFirst({
    where: { id: input.runId, userId: input.userId },
    select: {
      id: true, status: true, billingJobId: true, inputHash: true, budgetJson: true, conversationId: true,
    },
  });
  if (!run) {
    return { runId: input.runId, ok: false, status: "missing", reason: "运行不存在或无权访问。" };
  }
  if (input.conversationId && run.conversationId && input.conversationId !== run.conversationId) {
    return { runId: run.id, ok: false, status: run.status, reason: "这次运行不属于当前对话。" };
  }
  if (ALREADY_STARTED.has(run.status)) {
    return { runId: run.id, ok: true, status: run.status, jobId: run.billingJobId ?? undefined };
  }
  if (run.status !== "waiting_for_approval") {
    // A cancelled / failed / expired run must not be revived by a chat verb.
    return {
      runId: run.id,
      ok: false,
      status: run.status,
      reason: `这次运行的状态是「${run.status}」，已不能再提交。请重新起草计划。`,
    };
  }
  let budget: RunBudget;
  try {
    budget = JSON.parse(run.budgetJson) as RunBudget;
  } catch {
    return { runId: run.id, ok: false, status: run.status, reason: "运行的预算快照损坏，本次未提交。" };
  }
  const queued = await approveRunAndQueue({
    request: input.req,
    runId: run.id,
    inputHash: run.inputHash,
    budget,
  });
  if (!queued.ok) {
    return {
      runId: run.id,
      ok: false,
      status: run.status,
      reason: explain(queued.status, queued.data),
      ...(queued.status === 402 && queued.data && typeof queued.data === "object"
        ? {
            needFen: Number((queued.data as { needFen?: unknown }).needFen) || undefined,
            availableFen: Number((queued.data as { availableFen?: unknown }).availableFen) || undefined,
          }
        : {}),
    };
  }
  return { runId: run.id, ok: true, status: queued.run.status, jobId: queued.run.billingJobId ?? undefined };
}
