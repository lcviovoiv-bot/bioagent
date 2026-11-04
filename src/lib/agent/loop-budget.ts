/**
 * How far one turn may loop.
 *
 * Upstream Biomni's A1 loop runs with `recursion_limit: 500` and has no product
 * round cap: it keeps generating until the model answers with `<solution>`. Our
 * dialogue loop used to stop at a hard-coded 12 rounds and the approved plan
 * carried a fixed `maxToolCalls: 12`, which cut ordinary research short and made
 * the assistant tell the user to "continue" in the middle of a task.
 *
 * These limits now default to the approval validator's ceiling (100 tool calls) instead
 * of an arbitrary 12, and stay configurable per deployment. The bound still
 * exists because every round is a paid model call — it is a runaway guard, not a
 * workflow cap.
 */

export const DEFAULT_DIALOGUE_MAX_ROUNDS = 100;
export const DEFAULT_PLAN_MAX_TOOL_CALLS = 100;

/** The approval snapshot and content resolver reject budgets above 100 (the\n *  control runner itself allows 128, but 100 is the strictest validator). */
export const EXECUTOR_MAX_TOOL_CALLS = 100;

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt((raw ?? "").trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** Rounds in one conversation turn. 1..500, default 128. */
export function dialogueMaxRounds(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(env.BIOGENIUS_DIALOGUE_MAX_ROUNDS, DEFAULT_DIALOGUE_MAX_ROUNDS, 1, 500);
}

/** Tool calls budget frozen into an approved plan. 1..128, default 128. */
export function planMaxToolCalls(env: NodeJS.ProcessEnv = process.env): number {
  return clampInt(env.BIOGENIUS_PLAN_MAX_TOOL_CALLS, DEFAULT_PLAN_MAX_TOOL_CALLS, 1, EXECUTOR_MAX_TOOL_CALLS);
}
