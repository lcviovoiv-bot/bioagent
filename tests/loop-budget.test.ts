import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_DIALOGUE_MAX_ROUNDS,
  DEFAULT_PLAN_MAX_TOOL_CALLS,
  EXECUTOR_MAX_TOOL_CALLS,
  dialogueMaxRounds,
  planMaxToolCalls,
} from "../src/lib/agent/loop-budget";

/**
 * Upstream Biomni's A1 loop has no product round cap (`recursion_limit: 500`).
 * Our former fixed 12 cut ordinary research short, so the defaults now match the
 * executor ceiling and remain configurable. These cases pin the bounds so a bad
 * env value can never remove the runaway guard entirely.
 */
describe("dialogue loop budget", () => {
  it("defaults to the executor ceiling instead of the old 12", () => {
    assert.equal(DEFAULT_DIALOGUE_MAX_ROUNDS, 100);
    assert.equal(DEFAULT_PLAN_MAX_TOOL_CALLS, 100);
    assert.equal(dialogueMaxRounds({}), 100);
    assert.equal(planMaxToolCalls({}), 100);
  });

  it("honours an explicit configuration", () => {
    assert.equal(dialogueMaxRounds({ BIOGENIUS_DIALOGUE_MAX_ROUNDS: "40" }), 40);
    assert.equal(planMaxToolCalls({ BIOGENIUS_PLAN_MAX_TOOL_CALLS: "64" }), 64);
  });

  it("clamps so the bound cannot be disabled or exceed the executor", () => {
    assert.equal(dialogueMaxRounds({ BIOGENIUS_DIALOGUE_MAX_ROUNDS: "0" }), 1);
    assert.equal(dialogueMaxRounds({ BIOGENIUS_DIALOGUE_MAX_ROUNDS: "-5" }), 1);
    assert.equal(dialogueMaxRounds({ BIOGENIUS_DIALOGUE_MAX_ROUNDS: "100000" }), 500);
    assert.equal(planMaxToolCalls({ BIOGENIUS_PLAN_MAX_TOOL_CALLS: "999" }), EXECUTOR_MAX_TOOL_CALLS);
  });

  it("falls back to the default on a non-numeric value", () => {
    assert.equal(dialogueMaxRounds({ BIOGENIUS_DIALOGUE_MAX_ROUNDS: "many" }), 100);
    assert.equal(planMaxToolCalls({ BIOGENIUS_PLAN_MAX_TOOL_CALLS: " " }), 100);
  });
});
