/**
 * Refuse queue-style claims a turn never earned.
 *
 * Upstream biomni has no approval queue: a turn either drove the A1 kernel and
 * came back with real artifacts, or it has nothing to show. Model copy still
 * occasionally reaches for the retired vocabulary (「已进入执行队列」,
 * 「正在提交分析网关」), so every final reply is scrubbed here before it is
 * persisted.
 *
 * This module is the only surviving piece of the old confirmation flow. The
 * utterance classifier that read 「确认计划」/「开始执行」 out of the user's text,
 * the chat auto-start that approved the newest card and pre-froze its budget, and
 * the dispatcher that drove a run to `queued` behind the user's back are all
 * retired — `tests/run-nl-confirm.test.ts` fails if any of them comes back.
 */

/** Claims that are only true once a submission actually happened. */
const UNCOMMITTED_RUN_CLAIM =
  /计划已确认并进入执行队列|已进入执行队列|正在提交分析网关|正在提交到分析网关/;

/** Shown when scrubbing removed everything the reply had to say. */
export const UNCOMMITTED_RUN_FALLBACK =
  "这次没有拿到 A1 内核回传的真实输出，我不会在结果产出之前声称任务已经开始。把目标再发一次，我会重新交给 A1 在沙箱里执行。";

export function replyClaimsUncommittedRun(reply: string): boolean {
  return UNCOMMITTED_RUN_CLAIM.test(reply);
}

/** Drop queue/gateway claims unless this turn actually submitted. */
export function scrubUncommittedRunClaims(reply: string): string {
  if (!reply || !UNCOMMITTED_RUN_CLAIM.test(reply)) return reply;
  const kept = reply
    .split(/(?<=[。！？\n])/)
    .map((part) => part.trim())
    .filter((part) => part && !UNCOMMITTED_RUN_CLAIM.test(part));
  const cleaned = kept.join("");
  return cleaned.trim() || UNCOMMITTED_RUN_FALLBACK;
}
