/**
 * Natural-language control of the run in this conversation.
 *
 * BioMNI's agent executes the plan it writes; it has no separate approval
 * surface. BioAgent keeps the credit ledger, so 「确认计划」/「开始执行」 are the
 * conversation's own confirmation: they approve the run's sealed revision and
 * queue it in the same turn. Nothing here asks the user to find a task card, and
 * there is no lock step — a run is either waiting for approval or already moving.
 */
import { prisma } from "@/lib/db";
import { startChatRun } from "@/lib/agent/chat-autostart";
import { runCardRowFromRun, type RunCardRow } from "@/lib/agent/runtime/run-card";
import { summarizePlan } from "@/lib/plan/summary";
import { creditsFromFen } from "@/lib/money";

const PREFIX = "(?:(?:好的|好|行|可以|嗯|恩|请|帮我|那就|那)[，,\\s]*)?";
const TAIL = "(?:吧|了|[。.!！\\s]*)$";

/** 「确认」-style verbs: approve the run that is waiting. */
const CONFIRM_RE = new RegExp(
  `^${PREFIX}(?:确认计划|确认这份计划|确认该计划|锁定计划|锁定|就按这份计划|按这份计划执行|按此执行|确认)${TAIL}`,
);

/** 「开始执行」-style verbs: the same act — approval queues the run. */
const START_RE = new RegExp(
  `^${PREFIX}(?:批准执行|批准这个计划|批准该计划|批准计划|批准|开始执行|开始跑|开始|执行计划|执行|开跑|跑吧|启动|继续执行|下一步|按这个执行|就按这个执行|按这个计划执行)${TAIL}`,
);

/** Claims that are only true once a submission actually happened. */
const UNCOMMITTED_RUN_CLAIM =
  /计划已确认并进入执行队列|已进入执行队列|正在提交分析网关|正在提交到分析网关/;

export const RUN_UTTERANCE_COPY = {
  noRun: "当前没有可执行的计划。直接描述课题，我会起草并立刻开始执行。",
  startUnavailable: "这次提交没有可用的会话请求，无法预冻结积分。请在工作台对话里说「开始执行」。",
  alreadyStarted: "这份计划已在执行或已完成，不会重复提交。",
  scrubFallback:
    "我不能在提交真正发生之前声称任务已经开始。请在工作台对话里说「开始执行」，我会提交并回报运行编号。",
} as const;

export type RunUtteranceKind = "confirm" | "start";

export function isRunConfirmUtterance(query: string): boolean {
  return CONFIRM_RE.test(query.trim());
}

export function isRunStartUtterance(query: string): boolean {
  return START_RE.test(query.trim());
}

export function classifyRunUtterance(query: string): RunUtteranceKind | null {
  if (isRunStartUtterance(query)) return "start";
  if (isRunConfirmUtterance(query)) return "confirm";
  return null;
}

/** Drop queue/gateway claims unless this turn actually submitted. */
export function scrubUncommittedRunClaims(reply: string): string {
  if (!reply || !UNCOMMITTED_RUN_CLAIM.test(reply)) return reply;
  const kept = reply
    .split(/(?<=[。！？\n])/)
    .map((part) => part.trim())
    .filter((part) => part && !UNCOMMITTED_RUN_CLAIM.test(part));
  const cleaned = kept.join("");
  return cleaned.trim() || RUN_UTTERANCE_COPY.scrubFallback;
}

export function replyClaimsUncommittedRun(reply: string): boolean {
  return UNCOMMITTED_RUN_CLAIM.test(reply);
}

export type RunUtteranceOutcome = {
  reply: string;
  /** True only when this turn's call newly froze and submitted. */
  approved: boolean;
  plan: RunCardRow | null;
  steps: string[];
  job: { id: string; status: string; logTail: string } | null;
  run?: { id: string; status: string } | null;
};

type RunRef = { id: string; status: string };

function stepsOf(row: { pipelineId: string; estimateFen: number; paramsJson: string }): string[] {
  return summarizePlan(row).steps.map((step) => step.label);
}

const STARTED = new Set(["queued", "running", "completed"]);

/** The run a spoken verb applies to: the focused one, else the newest pending. */
async function findRunInContext(
  userId: string,
  conversationId: string,
  runIdHint?: string,
): Promise<RunRef | null> {
  if (runIdHint) {
    const hinted = await prisma.agentRun.findFirst({
      where: { id: runIdHint, userId, conversationId },
      select: { id: true, status: true },
    });
    if (hinted) return hinted;
  }
  const pending = await prisma.agentRun.findFirst({
    where: { userId, conversationId, status: "waiting_for_approval" },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true },
  });
  if (pending) return pending;
  // Nothing pending: fall back to the newest run so 「开始执行」 can answer with
  // its real state instead of pretending no analysis exists.
  return prisma.agentRun.findFirst({
    where: { userId, conversationId },
    orderBy: { createdAt: "desc" },
    select: { id: true, status: true },
  });
}

/**
 * Apply the spoken verb in this turn.
 *
 * Both kinds are the same act: approve revision 1 and queue the run, through the
 * same `startChatRun` path the draft-time auto-start uses, so a spoken start and
 * an automatic start cannot diverge in billing or idempotency.
 */
export async function applyRunUtterance(input: {
  query: string;
  userId: string;
  conversationId: string;
  /** The focused card the workbench is showing — a run id. */
  runId?: string;
  /** Required to submit: it carries the session and wallet authority. */
  billingRequest?: Request;
}): Promise<RunUtteranceOutcome | null> {
  if (!classifyRunUtterance(input.query)) return null;

  const run = await findRunInContext(input.userId, input.conversationId, input.runId);
  if (!run) {
    return { reply: RUN_UTTERANCE_COPY.noRun, approved: false, plan: null, steps: [], job: null };
  }
  const row = await runCardRowFromRun(run);
  const steps = row ? stepsOf(row) : [];
  if (!STARTED.has(run.status) && run.status !== "waiting_for_approval") {
    return {
      reply: `这次运行的状态是「${run.status}」，已不能再提交。请重新起草计划。`,
      approved: false,
      plan: row,
      steps,
      job: null,
      run,
    };
  }
  if (STARTED.has(run.status)) {
    return { reply: RUN_UTTERANCE_COPY.alreadyStarted, approved: false, plan: row, steps, job: null, run };
  }
  if (!input.billingRequest) {
    return { reply: RUN_UTTERANCE_COPY.startUnavailable, approved: false, plan: row, steps, job: null, run };
  }
  const outcome = await startChatRun({
    runId: run.id,
    userId: input.userId,
    req: input.billingRequest,
    conversationId: input.conversationId,
  });
  const after = await prisma.agentRun.findUnique({ where: { id: run.id }, select: { id: true, status: true } }) ?? run;
  const card = (await runCardRowFromRun(after)) ?? row;
  if (!outcome.ok) {
    return {
      reply: `计划已保存，但没有开始执行：${outcome.reason ?? "原因未知"}`,
      approved: false,
      plan: card,
      steps: card ? stepsOf(card) : [],
      job: null,
      run: after,
    };
  }
  return {
    reply: `已提交执行，预冻结 ${creditsFromFen(card?.estimateFen ?? 0)} 积分（运行 ${outcome.runId}），完成后多退少补。`,
    approved: true,
    plan: card,
    steps: card ? stepsOf(card) : [],
    job: null,
    run: after,
  };
}
