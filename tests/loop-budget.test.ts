import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_DIALOGUE_MAX_ROUNDS,
  DEFAULT_PLAN_MAX_TOOL_CALLS,
  DIALOGUE_ROUND_HARD_CEILING,
  EXECUTOR_MAX_TOOL_CALLS,
  dialogueMaxRounds,
  planMaxToolCalls,
} from "../src/lib/agent/loop-budget";

/**
 * Upstream Biomni's A1 loop has no product round cap: it keeps generating until
 * the model answers with `<solution>`. The dialogue loop therefore defaults to
 * unlimited; a positive env value is an operator-only guard, and 0/negative/
 * non-numeric all mean "no cap" rather than silently becoming 1 round.
 */
describe("dialogue loop budget", () => {
  it("defaults to unlimited, matching Biomni's no-product-cap loop", () => {
    assert.equal(DEFAULT_DIALOGUE_MAX_ROUNDS, Number.POSITIVE_INFINITY);
    assert.equal(DEFAULT_PLAN_MAX_TOOL_CALLS, 100);
    assert.equal(dialogueMaxRounds({}), Number.POSITIVE_INFINITY);
    assert.equal(planMaxToolCalls({}), 100);
  });

  it("honours an explicit operator guard", () => {
    assert.equal(dialogueMaxRounds({ BIOGENIUS_DIALOGUE_MAX_ROUNDS: "40" }), 40);
    assert.equal(planMaxToolCalls({ BIOGENIUS_PLAN_MAX_TOOL_CALLS: "64" }), 64);
  });

  it("treats zero, negative and non-numeric values as unlimited", () => {
    assert.equal(dialogueMaxRounds({ BIOGENIUS_DIALOGUE_MAX_ROUNDS: "0" }), Number.POSITIVE_INFINITY);
    assert.equal(dialogueMaxRounds({ BIOGENIUS_DIALOGUE_MAX_ROUNDS: "-5" }), Number.POSITIVE_INFINITY);
    assert.equal(dialogueMaxRounds({ BIOGENIUS_DIALOGUE_MAX_ROUNDS: "many" }), Number.POSITIVE_INFINITY);
    assert.equal(planMaxToolCalls({ BIOGENIUS_PLAN_MAX_TOOL_CALLS: " " }), 100);
  });

  it("keeps an absurd operator value from overflowing a counter", () => {
    assert.equal(dialogueMaxRounds({ BIOGENIUS_DIALOGUE_MAX_ROUNDS: "999999999" }), DIALOGUE_ROUND_HARD_CEILING);
    assert.equal(planMaxToolCalls({ BIOGENIUS_PLAN_MAX_TOOL_CALLS: "999" }), EXECUTOR_MAX_TOOL_CALLS);
  });
});
