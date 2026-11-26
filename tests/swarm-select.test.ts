/**
 * S3 — round selection and the repeat decision, without a database.
 *
 * Two claims are under test and both are about refusing to invent information:
 *
 *   - "best" is the member that reported the best number for **one agreed**
 *     metric; a round with no number, two competing metric names, or two
 *     contradictory directions has no winner;
 *   - a second round is a spend, so money and round ceilings outrank the
 *     condition, and a condition we cannot evaluate stops the run instead of
 *     being interpreted by vibes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decideRepeat,
  describeSelection,
  parseRepeatCondition,
  readMemberScore,
  selectRoundBest,
  type RoundSelection,
  type ScorableMember,
} from "../src/lib/agent/swarm/select";

type Score = { name: string; value: number; higher?: boolean };

function trace(score: Score | null | "malformed" = null): string {
  const entries: { kind: string; text: string }[] = [{ kind: "parse", text: "structured" }];
  if (score === "malformed") entries.push({ kind: "score", text: '{"name":"","value":"0.72±0.03"}' });
  else if (score) {
    entries.push({
      kind: "score",
      text: JSON.stringify({ name: score.name, value: score.value, higher_is_better: score.higher !== false }),
    });
  }
  return JSON.stringify(entries);
}

function member(id: string, ordinal: number, score: Score | null | "malformed", status = "done", node = "try"): ScorableMember {
  return { id, nodeName: node, ordinal, status, traceJson: trace(score) };
}

function selection(overrides: Partial<RoundSelection> = {}): RoundSelection {
  return {
    reason: "ok",
    metricName: "macro_rmse",
    higherIsBetter: false,
    bestMemberId: "m-best",
    bestNodeName: "try",
    bestOrdinal: 0,
    value: 0.72,
    candidates: 10,
    unscored: 0,
    ...overrides,
  };
}

const rmse = (value: number): Score => ({ name: "macro_rmse", value, higher: false });

test("a member's score is read from its trace, last entry first", () => {
  assert.deepEqual(readMemberScore(trace(rmse(0.72))), { name: "macro_rmse", value: 0.72, higherIsBetter: false });
  assert.deepEqual(readMemberScore(trace({ name: "auc", value: 0.81 })), { name: "auc", value: 0.81, higherIsBetter: true });

  // Two score entries (a retry appended): the newest answer is the one that counts.
  const both = JSON.stringify([
    { kind: "score", text: JSON.stringify({ name: "macro_rmse", value: 0.9, higher_is_better: false }) },
    { kind: "score", text: JSON.stringify({ name: "macro_rmse", value: 0.7, higher_is_better: false }) },
  ]);
  assert.equal(readMemberScore(both)?.value, 0.7);

  // Garbage is "no score", not "score 0": a member that wrote a range told us nothing.
  assert.equal(readMemberScore(trace("malformed")), null);
  assert.equal(readMemberScore("not json"), null);
  assert.equal(readMemberScore(""), null);
  assert.equal(readMemberScore(JSON.stringify([{ kind: "parse", text: "structured" }])), null);
});

test("selection takes the minimum when lower is better", () => {
  const result = selectRoundBest([member("a", 0, rmse(0.8)), member("b", 1, rmse(0.72)), member("c", 2, rmse(0.75))]);
  assert.equal(result.reason, "ok");
  assert.equal(result.bestMemberId, "b");
  assert.equal(result.value, 0.72);
  assert.equal(result.higherIsBetter, false);
  assert.equal(result.candidates, 3);
});

test("selection takes the maximum when higher is better", () => {
  const auc = (value: number): Score => ({ name: "auc", value });
  const result = selectRoundBest([member("a", 0, auc(0.71)), member("b", 1, auc(0.88)), member("c", 2, auc(0.83))]);
  assert.equal(result.bestMemberId, "b");
  assert.equal(result.value, 0.88);
  assert.equal(result.higherIsBetter, true);
});

test("equal values break to the earlier fan-out slot, whatever the row order", () => {
  const forward = selectRoundBest([member("a", 0, rmse(0.7)), member("b", 1, rmse(0.7))]);
  const backward = selectRoundBest([member("b", 1, rmse(0.7)), member("a", 0, rmse(0.7))]);
  assert.equal(forward.bestMemberId, "a");
  assert.equal(backward.bestMemberId, "a");
});

test("a failed member does not compete, however good its number looks", () => {
  const result = selectRoundBest([member("dead", 0, rmse(0.1), "error"), member("ok", 1, rmse(0.66))]);
  assert.equal(result.bestMemberId, "ok");
  assert.equal(result.candidates, 1);
});

test("a round with no reported number has no winner", () => {
  const result = selectRoundBest([member("a", 0, null), member("b", 1, null, "done"), member("c", 2, "malformed")]);
  assert.deepEqual(result, {
    reason: "no_candidates",
    metricName: null,
    higherIsBetter: null,
    bestMemberId: null,
    bestNodeName: null,
    bestOrdinal: null,
    value: null,
    candidates: 0,
    unscored: 3,
  });
});

test("two metric names with different support: the better-supported one decides", () => {
  const result = selectRoundBest([
    member("a", 0, rmse(0.8)),
    member("b", 1, rmse(0.7)),
    member("c", 2, { name: "auc", value: 0.99 }),
  ]);
  assert.equal(result.reason, "ok");
  assert.equal(result.metricName, "macro_rmse");
  assert.equal(result.bestMemberId, "b", "the lone AUC number is not comparable with an error");
  assert.equal(result.candidates, 2);
});

test("two metric names in a tie are ambiguous, not averaged", () => {
  const result = selectRoundBest([member("a", 0, rmse(0.8)), member("b", 1, { name: "auc", value: 0.9 })]);
  assert.equal(result.reason, "ambiguous_metric");
  assert.equal(result.metricName, null);
  assert.equal(result.bestMemberId, null);
  assert.equal(result.value, null);
});

test("capitalisation does not split one metric into two", () => {
  const result = selectRoundBest([
    member("a", 0, { name: "AUC", value: 0.7 }),
    member("b", 1, { name: "auc", value: 0.9 }),
  ]);
  assert.equal(result.reason, "ok");
  assert.equal(result.bestMemberId, "b");
  assert.equal(result.metricName, "AUC", "the first member's spelling is kept for display");

  // And a condition written in another case still applies to that metric.
  const decision = decideRepeat({
    repeatIf: "auc < 0.95",
    selection: result,
    round: 1,
    maxRounds: 5,
    budgetFen: 0,
    consumedFen: 0,
  });
  assert.equal(decision.repeat, true);
});

test("members disagreeing about direction leave the metric but no winner", () => {
  const result = selectRoundBest([
    member("a", 0, { name: "score", value: 0.8, higher: true }),
    member("b", 1, { name: "score", value: 0.2, higher: false }),
  ]);
  assert.equal(result.reason, "ambiguous_metric");
  assert.equal(result.metricName, "score");
  assert.equal(result.bestMemberId, null);
});

test("repeat_if is evaluated only in the metric/op/number shape", () => {
  assert.deepEqual(parseRepeatCondition("macro_rmse > 0.75"), { metric: "macro_rmse", op: ">", value: 0.75 });
  assert.deepEqual(parseRepeatCondition("  auc>=0.8 "), { metric: "auc", op: ">=", value: 0.8 });
  assert.deepEqual(parseRepeatCondition("loss <= 0.01。"), { metric: "loss", op: "<=", value: 0.01 });
  assert.deepEqual(parseRepeatCondition("误差 > 0.5"), { metric: "误差", op: ">", value: 0.5 });

  // Prose is upstream's format but not a mechanically evaluable condition.
  assert.equal(parseRepeatCondition("if prediction error is still above 0.75"), null);
  assert.equal(parseRepeatCondition("macro_rmse > abc"), null);
  assert.equal(parseRepeatCondition("macro_rmse"), null);
  assert.equal(parseRepeatCondition(""), null);
  assert.equal(parseRepeatCondition("macro_rmse > 0.7 and auc < 0.9"), null);
});

test("money outranks the condition", () => {
  const decision = decideRepeat({
    repeatIf: "macro_rmse > 0.75",
    selection: selection(),
    round: 1,
    maxRounds: 5,
    budgetFen: 100,
    consumedFen: 100,
  });
  assert.equal(decision.repeat, false);
  assert.equal(decision.reason, "budget_exhausted");
  assert.match(decision.detail, /100\/100/);
});

test("the approved round count is a ceiling, not a target", () => {
  const decision = decideRepeat({
    repeatIf: "macro_rmse > 0.75",
    selection: selection(),
    round: 5,
    maxRounds: 5,
    budgetFen: 0,
    consumedFen: 0,
  });
  assert.equal(decision.repeat, false);
  assert.equal(decision.reason, "rounds_exhausted");
});

test("a round whose node failed does not repeat", () => {
  const decision = decideRepeat({
    repeatIf: "macro_rmse > 0.75",
    selection: selection(),
    round: 1,
    maxRounds: 5,
    budgetFen: 0,
    consumedFen: 0,
    failedNodes: ["train"],
  });
  assert.equal(decision.repeat, false);
  assert.equal(decision.reason, "round_failed");
  assert.match(decision.detail, /train/);
});

test("no winner means no next round, and the reason says so", () => {
  const decision = decideRepeat({
    repeatIf: "macro_rmse > 0.75",
    selection: selection({ reason: "no_candidates", bestMemberId: null, metricName: null, value: null }),
    round: 1,
    maxRounds: 5,
    budgetFen: 0,
    consumedFen: 0,
  });
  assert.equal(decision.repeat, false);
  assert.equal(decision.reason, "no_selection");
  assert.match(decision.detail, /同一次实验/);
});

test("a plan without repeat_if runs exactly one round", () => {
  const decision = decideRepeat({ repeatIf: "", selection: selection(), round: 1, maxRounds: 5, budgetFen: 0, consumedFen: 0 });
  assert.equal(decision.repeat, false);
  assert.equal(decision.reason, "repeat_if_missing");
  assert.match(decision.detail, /macro_rmse=0.72/, "the winner is still recorded");
});

test("an unparsed condition stops the run and carries the original text", () => {
  const decision = decideRepeat({
    repeatIf: "if error is still above 0.75",
    selection: selection(),
    round: 1,
    maxRounds: 5,
    budgetFen: 0,
    consumedFen: 0,
  });
  assert.equal(decision.repeat, false);
  assert.equal(decision.reason, "repeat_if_unparsed");
  assert.match(decision.detail, /if error is still above 0\.75/);
});

test("a condition about another metric cannot be applied to this round's winner", () => {
  const decision = decideRepeat({
    repeatIf: "auc > 0.9",
    selection: selection(),
    round: 1,
    maxRounds: 5,
    budgetFen: 0,
    consumedFen: 0,
  });
  assert.equal(decision.repeat, false);
  assert.equal(decision.reason, "condition_metric_mismatch");
});

test("a true condition opens the next round and names what it carries", () => {
  const decision = decideRepeat({
    repeatIf: "macro_rmse > 0.75",
    selection: selection({ value: 0.78 }),
    round: 1,
    maxRounds: 5,
    budgetFen: 0,
    consumedFen: 0,
  });
  assert.equal(decision.repeat, true);
  assert.equal(decision.reason, "repeat");
  assert.match(decision.detail, /macro_rmse=0\.78/);
  assert.match(decision.detail, /第 2 轮/);
});

test("a false condition stops on its own terms", () => {
  const decision = decideRepeat({
    repeatIf: "macro_rmse > 0.75",
    selection: selection({ value: 0.72 }),
    round: 1,
    maxRounds: 5,
    budgetFen: 0,
    consumedFen: 0,
  });
  assert.equal(decision.repeat, false);
  assert.equal(decision.reason, "condition_false");
});

test("the selection line always says who won or why nobody did", () => {
  assert.match(describeSelection(selection()), /macro_rmse.*越小越好.*try#0 = 0\.72.*10 个候选/);
  assert.match(describeSelection(selection({ reason: "no_candidates", unscored: 4 })), /4 个成员未给 score/);
  assert.match(describeSelection(selection({ reason: "ambiguous_metric", metricName: null })), /指标名不一致/);
  assert.match(describeSelection(selection({ reason: "ambiguous_metric", metricName: "score" })), /方向不一致/);
});
