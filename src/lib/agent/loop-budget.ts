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
import { a1GateMode } from "@/lib/agent/a1/gate-mode";

export const DEFAULT_DIALOGUE_MAX_ROUNDS = 100;
export const DEFAULT_PLAN_MAX_TOOL_CALLS = 100;

/** The approval snapshot and content resolver reject budgets above 100 (the\n *  control runner itself allows 128, but 100 is the strictest validator). */
export const EXECUTOR_MAX_TOOL_CALLS = 100;

/**
 * The A1 executor's own ceiling when the Biomni gate is open.
 *
 * Biomni drives its graph with `recursion_limit: 500`, so a Biomni run is
 * bounded by the executor's semantics, not by a per-plan product cap. The
 * Python control runner enforces the same number (`a1_control_runner.py`), and
 * the sqlite/guardian session ceilings were raised with it so an approved
 * budget is not accepted by one layer and rejected by the next.
 */
export const BIOMNI_EXECUTOR_MAX_TOOL_CALLS = 500;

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

/**
 * Tool-call budget frozen into a new run's revision.
 *
 * Frozen keeps the approval validator's per-plan cap exactly as before. Biomni
 * does not freeze a product cap at all: it records the executor ceiling, which
 * is the largest budget the A1 runtime can honour.
 */
export function runMaxToolCalls(env: NodeJS.ProcessEnv = process.env): number {
  return a1GateMode(env) === "biomni" ? BIOMNI_EXECUTOR_MAX_TOOL_CALLS : planMaxToolCalls(env);
}

/**
 * Highest `maxToolCalls` the approval chain may accept for this gate.
 *
 * Every validator on the approval path (the approve route, the approved-content
 * resolver and the execution-policy snapshot) shares this ceiling so the value
 * the create route froze is accepted end to end. Frozen stays at 100, so a
 * frozen approval above the old limit is still rejected.
 */
export function toolCallBudgetCeiling(env: NodeJS.ProcessEnv = process.env): number {
  return a1GateMode(env) === "biomni" ? BIOMNI_EXECUTOR_MAX_TOOL_CALLS : EXECUTOR_MAX_TOOL_CALLS;
}
