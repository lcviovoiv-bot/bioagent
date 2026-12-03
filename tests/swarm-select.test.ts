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
  readHigherIsBetter,
  readMemberScore,
  readScoreValue,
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

/** The exact behavioural edges of the two shared readers. */

/** A trace whose score payload is written verbatim, so odd values survive JSON. */
function rawTrace(value: unknown, higher: unknown = false, name = "macro_rmse"): string {
  const payload: Record<string, unknown> = { name, value, higher_is_better: higher };
  return JSON.stringify([{ kind: "parse", text: "structured" }, { kind: "score", text: JSON.stringify(payload) }]);
}

function rawMember(id: string, ordinal: number, value: unknown, higher: unknown = false, status = "done"): ScorableMember {
  return { id, nodeName: "try", ordinal, status, traceJson: rawTrace(value, higher) };
}

test("null, blank, boolean and container values are not scores", () => {
  for (const value of [null, "", "   ", false, true, [], {}]) {
    assert.equal(readMemberScore(rawTrace(value)), null, `value ${JSON.stringify(value)} must not be a score`);
  }
  // A string that is not entirely a number told us nothing comparable.
  assert.equal(readMemberScore(rawTrace("0.72±0.03")), null);

  // NaN/Infinity do not survive JSON as themselves, so probe the reader directly.
  assert.equal(readScoreValue(Number.NaN), null);
  assert.equal(readScoreValue(Number.POSITIVE_INFINITY), null);
  assert.equal(readScoreValue(Number.NEGATIVE_INFINITY), null);
  assert.equal(readScoreValue(undefined), null);
  assert.equal(readScoreValue({}), null);
  assert.equal(readScoreValue([]), null);
  assert.equal(readScoreValue("abc"), null);
});

test("a member with no score cannot win a lower-is-better round by defaulting to zero", () => {
  const result = selectRoundBest([rawMember("silent", 0, null), member("real", 1, rmse(0.9))]);
  assert.equal(result.reason, "ok");
  assert.equal(result.bestMemberId, "real", "the member that actually measured something wins");
  assert.equal(result.value, 0.9);
  assert.equal(result.candidates, 1);
  assert.equal(result.unscored, 1);

  // A round where nobody reported a number is still "no winner", never "0 wins".
  const empty = selectRoundBest([rawMember("a", 0, null), rawMember("b", 1, "")]);
  assert.equal(empty.reason, "no_candidates");
  assert.equal(empty.bestMemberId, null);
  assert.equal(empty.unscored, 2);
});

test("zero is a real score, whether written as a number or as a string", () => {
  assert.deepEqual(readMemberScore(trace(rmse(0))), { name: "macro_rmse", value: 0, higherIsBetter: false });
  assert.deepEqual(readMemberScore(rawTrace("0")), { name: "macro_rmse", value: 0, higherIsBetter: false });

  for (const candidate of [rawMember("zero", 1, 0), rawMember("zero", 1, "0")]) {
    const result = selectRoundBest([member("worse", 0, rmse(0.4)), candidate]);
    assert.equal(result.reason, "ok");
    assert.equal(result.bestMemberId, "zero", "0 is the smallest error, not a missing one");
    assert.equal(result.value, 0);
  }
});

test("higher_is_better is read from every spelling a planner may write", () => {
  for (const lower of [false, "false", " FALSE ", 0, "0", "no", "No"]) {
    assert.equal(readHigherIsBetter(lower), false, `${JSON.stringify(lower)} means smaller is better`);
  }
  for (const higher of [true, "true", 1, "yes", undefined, null, "maybe"]) {
    assert.equal(readHigherIsBetter(higher), true, `${JSON.stringify(higher)} keeps the default`);
  }

  // The string spelling and the boolean spelling must produce the same score.
  assert.deepEqual(readMemberScore(rawTrace(0.72, "false")), readMemberScore(rawTrace(0.72, false)));

  // And the direction must actually rank, not just set a flag.
  const result = selectRoundBest([rawMember("large", 0, 0.9, "false"), rawMember("small", 1, 0.7, "false")]);
  assert.equal(result.bestMemberId, "small", 'the string "false" still means lower is better');
  assert.equal(result.higherIsBetter, false);
});

test("a tie in support between two opposite-direction metrics names no winner", () => {
  const result = selectRoundBest([
    member("a", 0, rmse(0.8)),
    member("b", 1, rmse(0.7)),
    member("c", 2, { name: "auc", value: 0.9 }),
    member("d", 3, { name: "auc", value: 0.95 }),
  ]);
  assert.equal(result.reason, "ambiguous_metric");
  assert.equal(result.metricName, null);
  assert.equal(result.bestMemberId, null);
  assert.equal(result.value, null);
  assert.equal(result.candidates, 4);
});

test("equal values are broken by fan-out ordinal even when the ids sort the other way", () => {
  const result = selectRoundBest([member("z", 0, rmse(0.7)), member("a", 1, rmse(0.7))]);
  assert.equal(result.reason, "ok");
  assert.equal(result.bestMemberId, "z", "ordinal 0 wins regardless of id order");
  assert.equal(result.bestOrdinal, 0);
});

test("a full agent ceiling stops a repeat the condition would have bought", () => {
  const base = {
    repeatIf: "macro_rmse > 0.75",
    selection: selection({ value: 0.78 }),
    round: 1,
    maxRounds: 5,
    budgetFen: 100,
    consumedFen: 40,
  };

  const full = decideRepeat({ ...base, maxAgents: 4, totalMembers: 4 });
  assert.equal(full.repeat, false);
  assert.equal(full.reason, "agents_exhausted");
  assert.match(full.detail, /4\/4/);
  assert.match(full.detail, /第 2 轮/);

  const room = decideRepeat({ ...base, maxAgents: 4, totalMembers: 3 });
  assert.equal(room.repeat, true, "one slot left is enough to staff the next round");

  // Ceilings still outrank the gate: money first, then rounds.
  assert.equal(
    decideRepeat({ ...base, consumedFen: 100, maxAgents: 4, totalMembers: 4 }).reason,
    "budget_exhausted",
  );
  assert.equal(decideRepeat({ ...base, round: 5, maxAgents: 4, totalMembers: 4 }).reason, "rounds_exhausted");
  // A full ceiling does not manufacture a repeat out of a false condition.
  assert.equal(
    decideRepeat({ ...base, selection: selection({ value: 0.72 }), maxAgents: 4, totalMembers: 4 }).reason,
    "condition_false",
  );
  // Only one of the two counts is not a gate: the old behaviour is preserved.
  assert.equal(decideRepeat({ ...base, maxAgents: 4 }).repeat, true);
  const legacy = decideRepeat(base);
  assert.equal(legacy.repeat, true);
  assert.equal(legacy.reason, "repeat");
});

/* ---------------------------------------------------------------- *
 * 验收补充：空分数不留胜者、名额耗尽是最后一道闸
 * ---------------------------------------------------------------- */

test("验收：所有成员都没报 score 时不崩、不随机挑人、不重复下一轮", () => {
  // 三种「没有分数」的写法一起上：缺 entry、null、malformed。
  const result = selectRoundBest([
    member("a", 0, null),
    member("b", 1, null),
    member("c", 2, "malformed"),
  ]);
  assert.equal(result.reason, "no_candidates");
  assert.equal(result.bestMemberId, null, "不能从没有分数的人里挑一个当胜者");
  assert.equal(result.bestOrdinal, null);
  assert.equal(result.value, null);
  assert.equal(result.candidates, 0);
  assert.equal(result.unscored, 3);
  assert.match(describeSelection(result), /无成员报出指标/, "文案必须说清楚没有胜者");

  // 没有胜者就不该开下一轮 —— 否则等于把同一次实验再做一遍。
  const decision = decideRepeat({
    repeatIf: "macro_rmse > 0.75",
    selection: result,
    round: 1,
    maxRounds: 5,
    budgetFen: 0,
    consumedFen: 0,
    maxAgents: 10,
    totalMembers: 3,
  });
  assert.equal(decision.repeat, false);
  assert.equal(decision.reason, "no_selection");
});

test("验收：agents_exhausted 是最后一道闸 —— 失败与无胜者都排在它前面", () => {
  const fullCeiling = { maxAgents: 8, totalMembers: 8 };

  // 条件成立、名额也满了：两个前提都一样，唯一能区分顺序的是谁先返回。
  const conditionWouldRepeat = {
    repeatIf: "macro_rmse > 0.75",
    selection: selection({ value: 0.9 }),
    round: 1,
    maxRounds: 5,
    budgetFen: 0,
    consumedFen: 0,
    ...fullCeiling,
  };
  assert.equal(decideRepeat(conditionWouldRepeat).reason, "agents_exhausted");

  // 节点失败率过半：要报 round_failed，而不是拿「名额已满」掩盖失败原因。
  assert.equal(
    decideRepeat({ ...conditionWouldRepeat, failedNodes: ["fit"] }).reason,
    "round_failed",
  );

  // 本轮没有胜者：要报 no_selection，而不是「名额已满」。
  assert.equal(
    decideRepeat({
      ...conditionWouldRepeat,
      selection: selection({ reason: "no_candidates", bestMemberId: null, metricName: null, value: null }),
    }).reason,
    "no_selection",
  );

  // 预算与轮数仍排在失败/胜者之前（既有优先级不变）。
  assert.equal(decideRepeat({ ...conditionWouldRepeat, failedNodes: ["fit"], consumedFen: 100, budgetFen: 100 }).reason, "budget_exhausted");
  assert.equal(decideRepeat({ ...conditionWouldRepeat, failedNodes: ["fit"], round: 5 }).reason, "rounds_exhausted");

  // 条件不成立时也不该报名额耗尽：没打算开新轮，名额满不满无关。
  assert.equal(
    decideRepeat({ ...conditionWouldRepeat, selection: selection({ value: 0.72 }) }).reason,
    "condition_false",
  );
});
