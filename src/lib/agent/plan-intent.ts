/**
 * Natural-language control of the plan in this conversation.
 *
 * Biomni's agent executes the plan it writes; it has no separate approval
 * surface. BioAgent keeps the credit ledger, so 「确认计划」/「开始执行」 are the
 * conversation's own confirmation: they lock and submit the plan in the same
 * turn. Nothing here asks the user to find a task card.
 */

const PREFIX = "(?:(?:好的|好|行|可以|嗯|恩|请|帮我|那就|那)[，,\\s]*)?";
const TAIL = "(?:吧|了|[。.!！\\s]*)$";

const LOCK_RE = new RegExp(
  `^${PREFIX}(?:确认计划|确认这份计划|确认该计划|锁定计划|锁定|就按这份计划|按这份计划执行|按此执行|确认)${TAIL}`,
);

const START_RE = new RegExp(
  `^${PREFIX}(?:批准执行|批准这个计划|批准该计划|批准计划|批准|开始执行|开始跑|开始|执行计划|执行|开跑|跑吧|启动|继续执行|下一步|按这个执行|就按这个执行|按这个计划执行)${TAIL}`,
);

/** Claims that are only true once a submission actually happened. */
const UNCOMMITTED_RUN_CLAIM =
  /计划已确认并进入执行队列|已进入执行队列|正在提交分析网关|正在提交到分析网关/;

export const PLAN_UTTERANCE_COPY = {
  locked: `计划已锁定，正在提交执行；积分按预估预冻结，完成后多退少补。`,
  startNoPlan: "当前没有可执行的计划。直接描述课题，我会起草并立刻开始执行。",
  startUnavailable: "这次提交没有可用的会话请求，无法预冻结积分。请在工作台对话里说「开始执行」。",
  alreadyStarted: "这份计划已在执行或已完成，不会重复提交。",
  starting: "计划正在提交中，不会重复提交。",
  lockNoPlan: "当前没有可锁定的草案。直接描述课题，我会起草并立刻开始执行。",
  scrubFallback:
    "我不能在提交真正发生之前声称任务已经开始。请在工作台对话里说「开始执行」，我会提交并回报运行编号。",
} as const;

export type PlanUtteranceKind = "lock" | "start";

export function isPlanLockUtterance(query: string): boolean {
  return LOCK_RE.test(query.trim());
}

export function isPlanStartUtterance(query: string): boolean {
  return START_RE.test(query.trim());
}

export function classifyPlanUtterance(query: string): PlanUtteranceKind | null {
  if (isPlanStartUtterance(query)) return "start";
  if (isPlanLockUtterance(query)) return "lock";
  return null;
}

export type LockTarget = { id: string; status?: string };

const CLIENT_LOCKABLE = new Set(["", "draft", "locked"]);

/**
 * Plan id the chat client should POST to `/api/plans/:id/lock`.
 * Confirmed / in-flight plans are not locked again from the button path.
 */
export function shouldInvokeLockApi(query: string, plan: LockTarget | null | undefined): string | null {
  if (!plan?.id || !isPlanLockUtterance(query)) return null;
  const status = plan.status ?? "";
  if (!CLIENT_LOCKABLE.has(status)) return null;
  return plan.id;
}

/** Drop queue/gateway claims unless this turn actually submitted. */
export function scrubUncommittedRunClaims(reply: string): string {
  if (!reply || !UNCOMMITTED_RUN_CLAIM.test(reply)) return reply;
  const kept = reply
    .split(/(?<=[。！？\n])/)
    .map((part) => part.trim())
    .filter((part) => part && !UNCOMMITTED_RUN_CLAIM.test(part));
  const cleaned = kept.join("");
  return cleaned.trim() || PLAN_UTTERANCE_COPY.scrubFallback;
}

export function replyClaimsUncommittedRun(reply: string): boolean {
  return UNCOMMITTED_RUN_CLAIM.test(reply);
}
