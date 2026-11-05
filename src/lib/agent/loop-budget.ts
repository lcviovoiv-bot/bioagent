/**
 * How far one turn may loop.
 *
 * Upstream Biomni's A1 loop has no product round cap: it keeps generating until
 * the model answers with `<solution>` (its LangGraph `recursion_limit: 500` is
 * only a framework backstop). Our dialogue loop used to stop at a hard-coded 12
 * rounds, then at 100 — and the 100-round wall still surfaced as
 * "This turn reached its 100-round limit", which is the bug this module now
 * removes.
 *
 * The dialogue loop is unlimited by default. `BIOGENIUS_DIALOGUE_MAX_ROUNDS` is
 * an operator-only opt-in guard for a bounded deployment; it is not a product
 * ceiling and is never set by the application. The real stops are the model's
 * final answer, an abort, or the provider timeout.
 */
import { a1GateMode } from "@/lib/agent/a1/gate-mode";

export const DEFAULT_DIALOGUE_MAX_ROUNDS = Number.POSITIVE_INFINITY;
export const DEFAULT_PLAN_MAX_TOOL_CALLS = 100;

/** Operator opt-in cap can never be raised into an accidental integer overflow. */
export const DIALOGUE_ROUND_HARD_CEILING = 1_000_000;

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

/**
 * Rounds in one conversation turn.
 *
 * Unlimited by default (Biomni parity). A positive integer in
 * `BIOGENIUS_DIALOGUE_MAX_ROUNDS` opts into a deployment guard; `0`, a negative
 * value, a non-number or no value all mean unlimited. The value is clamped only
 * to keep an absurd operator value from overflowing counters.
 */
export function dialogueMaxRounds(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env.BIOGENIUS_DIALOGUE_MAX_ROUNDS ?? "").trim();
  if (!raw) return DEFAULT_DIALOGUE_MAX_ROUNDS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_DIALOGUE_MAX_ROUNDS;
  return Math.min(parsed, DIALOGUE_ROUND_HARD_CEILING);
}

/** Tool calls budget frozen into an approved plan. 1..100, default 100. */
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
