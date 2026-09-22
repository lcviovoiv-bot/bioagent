import { CONFIRM_COPY } from "@/lib/plan/status";

/**
 * Natural-language gate between a chat draft and the right-hand task card.
 *
 * 「确认计划」locks (same outcome as 锁定计划). It does not freeze or submit.
 * 「批准」in chat never freezes or submits. The user approves on the task card.
 */

const PREFIX = "(?:(?:好的|好|行|可以|嗯|恩|请|帮我|那就|那)[，,\\s]*)?";
const TAIL = "(?:吧|了)?[。.!！\\s]*";

const LOCK_RE = new RegExp(
  `^${PREFIX}(?:确认计划|确认这份计划|确认该计划|锁定计划|按这个执行|就按这份计划|就按这个执行|按这个计划执行|按这份计划执行|按此执行|确认)${TAIL}$`,
);

const APPROVE_RE = new RegExp(
  `^${PREFIX}(?:批准执行|批准这个计划|批准该计划|批准计划|批准)${TAIL}$`,
);

/** Claims that are only true after lock and approve both succeeded. */
const UNCOMMITTED_RUN_CLAIM =
  /计划已确认并进入执行队列|已进入执行队列|正在提交分析网关|正在提交到分析网关/;

export const PLAN_UTTERANCE_COPY = {
  locked: `计划已锁定。请在右侧任务卡点击「${CONFIRM_COPY.approveButton}」。锁定不会预冻结积分，也不会提交天河或进入执行队列。`,
  noPlan: "当前没有可锁定的草案。请先描述课题或从目录点选流程，起草后再说「确认计划」。",
  approveNeedsLock: `计划尚未锁定，不能批准。请先说「确认计划」或点击「${CONFIRM_COPY.lockButton}」，再到右侧任务卡点击「${CONFIRM_COPY.approveButton}」。批准才会预冻结积分。`,
  approveNoPlan: `当前没有已锁定的计划可批准。请先起草并确认计划，再在右侧任务卡点击「${CONFIRM_COPY.approveButton}」。`,
  approveOnCard: `请在右侧任务卡点击「${CONFIRM_COPY.approveButton}」。在对话里说「批准」不会预冻结积分，也不会提交计算。`,
  alreadyApproved: `这份计划已在右侧任务卡批准。请在任务卡查看进度。在对话里再说「批准」不会重复提交。`,
  approving: "计划正在右侧任务卡的批准流程中。请在任务卡查看。在对话里说「批准」不会再次提交。",
  scrubFallback:
    "我不能在锁定和批准都完成之前声称任务已经提交。请先锁定计划，再在右侧任务卡点击「批准」。",
} as const;

export type PlanUtteranceKind = "lock" | "approve";

export function isPlanLockUtterance(query: string): boolean {
  return LOCK_RE.test(query.trim());
}

export function isPlanApproveUtterance(query: string): boolean {
  return APPROVE_RE.test(query.trim());
}

export function classifyPlanUtterance(query: string): PlanUtteranceKind | null {
  if (isPlanApproveUtterance(query)) return "approve";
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

/** Drop queue/gateway claims unless this turn actually approved. */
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
