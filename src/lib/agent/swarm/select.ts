/**
 * Round selection: which member is "best", and whether the run repeats.
 *
 * Upstream's model-improvement case is the reference behaviour: ten agents each
 * try a different idea **on the best model so far**, one frozen validation split
 * decides which idea won, and the next round starts from that winner. Two things
 * follow from it and are enforced here:
 *
 * - **Selection needs a number, not an opinion.** The winner is the member that
 *   reported the best value for one agreed metric. There is no "the model felt
 *   best" path: without a reported number there is no best, and without a best
 *   there is no next round. Repeating without selection would buy N paraphrases
 *   of the same experiment, which is the failure mode `prompt.ts` already warns
 *   members about.
 * - **A repeat is a spend, so the condition is evaluated mechanically.** The
 *   ceilings (money, rounds) are commitments made at approval time and outrank
 *   any condition. `repeat_if` is upstream prose; only the shape
 *   `<metric> <op> <number>` is evaluated, and anything else stops the run with
 *   the reason recorded rather than being guessed at.
 *
 * Everything here is pure: it takes member rows and returns a decision. Writing
 * the ledger and opening the next round is the pump's job.
 */

/** What a member reported about its own result. Stored as a `score` trace entry. */
export interface MemberScore {
  name: string;
  value: number;
  higherIsBetter: boolean;
}

/** The subset of a member row selection needs. */
export interface ScorableMember {
  id: string;
  nodeName: string;
  ordinal: number;
  status: string;
  traceJson: string;
}

export type SelectionReason = "ok" | "no_candidates" | "ambiguous_metric";

export interface RoundSelection {
  reason: SelectionReason;
  /** Metric the winner was chosen on; null when nothing comparable was reported. */
  metricName: string | null;
  higherIsBetter: boolean | null;
  bestMemberId: string | null;
  bestNodeName: string | null;
  bestOrdinal: number | null;
  /** The winner's value, never a mean: the best member *is* the round's result. */
  value: number | null;
  /** Members that reported a usable number for the chosen metric. */
  candidates: number;
  /** Done members that reported no score at all. */
  unscored: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/**
 * A member's reported number, or null when it did not report one.
 *
 * `Number()` is a conversion, not a validation: `Number(null)`, `Number("")`,
 * `Number(false)` and `Number([])` are all `0`, and `0` passes `Number.isFinite`.
 * A member that wrote `"value": null` would therefore be read as a perfect score
 * on a lower-is-better metric, win the round, be written to the ledger as `0`, and
 * seed the next round with a number nobody measured. Only a real finite number, or
 * a non-empty string that parses as one, counts; `"0.72±0.03"` does not.
 */
export function readScoreValue(raw: unknown): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** The explicit spellings that mean "smaller is better"; everything else keeps the default. */
const LOWER_IS_BETTER_WORDS: ReadonlySet<string> = new Set(["false", "0", "no"]);

/**
 * `higher_is_better`, read as a whitelist of false.
 *
 * `!== false` only catches the boolean: a model writing `"false"` (a string) or `0`
 * was read as "higher is better", which reverses a minimisation metric — the winner
 * becomes the worst member, and `repeat_if` then spends another round on it. Only
 * the explicit false spellings flip the direction; a missing field keeps the
 * documented default of "higher is better".
 */
export function readHigherIsBetter(raw: unknown): boolean {
  if (raw === false || raw === 0) return false;
  if (typeof raw === "string") return !LOWER_IS_BETTER_WORDS.has(raw.trim().toLowerCase());
  return true;
}

/**
 * Read the last `score` entry of a member trace.
 *
 * Last, not first: a retried member appends, and the newest answer is the one
 * that counts. Anything malformed is "no score" — a member that wrote
 * `"value": "0.72±0.03"` told us nothing comparable.
 */
export function readMemberScore(traceJson: string): MemberScore | null {
  let entries: unknown;
  try {
    entries = JSON.parse(traceJson || "[]");
  } catch {
    return null;
  }
  if (!Array.isArray(entries)) return null;

  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = asRecord(entries[i]);
    if (!entry || entry.kind !== "score" || typeof entry.text !== "string") continue;
    let payload: unknown;
    try {
      payload = JSON.parse(entry.text);
    } catch {
      return null;
    }
    const record = asRecord(payload);
    if (!record) return null;
    const name = typeof record.name === "string" ? record.name.trim() : "";
    const value = readScoreValue(record.value);
    if (!name || value === null) return null;
    return { name, value, higherIsBetter: readHigherIsBetter(record.higher_is_better) };
  }
  return null;
}

function better(a: { score: MemberScore; ordinal: number; nodeName: string; id: string }, b: typeof a): boolean {
  if (a.score.value !== b.score.value) {
    return a.score.higherIsBetter ? a.score.value > b.score.value : a.score.value < b.score.value;
  }
  // Equal numbers are broken deterministically, so two pumps never disagree about
  // who won: earlier fan-out slot first, then node name, then id.
  if (a.ordinal !== b.ordinal) return a.ordinal < b.ordinal;
  if (a.nodeName !== b.nodeName) return a.nodeName < b.nodeName;
  return a.id < b.id;
}

/**
 * Pick the round's best member.
 *
 * Only `done` members compete: an error is a missing experiment, not a bad one,
 * and letting it in would let a failed member "win" by reporting nothing.
 * Metrics are not averaged or ranked across names — if the round reported two
 * different measurements with equal support, nothing is comparable and no best
 * is named. That is a visible stop, not a silent coin flip.
 */
export function selectRoundBest(members: ScorableMember[]): RoundSelection {
  const scored: { member: ScorableMember; score: MemberScore }[] = [];
  let unscored = 0;
  for (const member of members) {
    if (member.status !== "done") continue;
    const score = readMemberScore(member.traceJson);
    if (score) scored.push({ member, score });
    else unscored += 1;
  }

  if (scored.length === 0) {
    return {
      reason: "no_candidates",
      metricName: null,
      higherIsBetter: null,
      bestMemberId: null,
      bestNodeName: null,
      bestOrdinal: null,
      value: null,
      candidates: 0,
      unscored,
    };
  }

  const byName = new Map<string, { member: ScorableMember; score: MemberScore }[]>();
  const order: string[] = [];
  for (const item of scored) {
    // Case-insensitive grouping: "AUC" and "auc" are one metric. Two members that
    // disagree about capitalisation must not look like two different measurements.
    const key = item.score.name.toLowerCase();
    const list = byName.get(key);
    if (list) list.push(item);
    else {
      byName.set(key, [item]);
      order.push(key);
    }
  }

  let metricKey = order[0];
  for (const name of order) {
    if ((byName.get(name)?.length ?? 0) > (byName.get(metricKey)?.length ?? 0)) metricKey = name;
  }
  const leaders = order.filter((name) => byName.get(name)?.length === byName.get(metricKey)?.length);
  if (leaders.length > 1) {
    return {
      reason: "ambiguous_metric",
      metricName: null,
      higherIsBetter: null,
      bestMemberId: null,
      bestNodeName: null,
      bestOrdinal: null,
      value: null,
      candidates: scored.length,
      unscored,
    };
  }

  const group = byName.get(metricKey) ?? [];
  /** Display spelling, as the first member that reported this metric wrote it. */
  const metricName = group[0]?.score.name ?? metricKey;
  const directions = new Set(group.map((item) => item.score.higherIsBetter));
  if (directions.size > 1) {
    // Two members disagreeing about whether lower is better makes "best"
    // undefined; naming a winner here would be inventing a direction.
    return {
      reason: "ambiguous_metric",
      metricName,
      higherIsBetter: null,
      bestMemberId: null,
      bestNodeName: null,
      bestOrdinal: null,
      value: null,
      candidates: group.length,
      unscored,
    };
  }

  const ranked = group.map((item) => ({
    score: item.score,
    ordinal: item.member.ordinal,
    nodeName: item.member.nodeName,
    id: item.member.id,
  }));
  const winner = ranked.reduce((best, item) => (better(item, best) ? item : best));

  return {
    reason: "ok",
    metricName,
    higherIsBetter: winner.score.higherIsBetter,
    bestMemberId: winner.id,
    bestNodeName: winner.nodeName,
    bestOrdinal: winner.ordinal,
    value: winner.score.value,
    candidates: group.length,
    unscored,
  };
}

export type RepeatOperator = ">" | ">=" | "<" | "<=" | "==" | "!=";

export interface RepeatCondition {
  metric: string;
  op: RepeatOperator;
  value: number;
}

/** `<metric> <op> <number>`, with an optional trailing full stop. Nothing else. */
const REPEAT_SHAPE = /^\s*([\p{L}_][\p{L}\p{N}_.:\-]*)\s*(>=|<=|==|!=|>|<)\s*(-?\d+(?:\.\d+)?)\s*[.。]?\s*$/u;

/**
 * Parse the mechanically evaluable subset of `repeat_if`.
 *
 * Upstream writes this field for humans ("if prediction error is still above
 * 0.75"). A natural-language condition cannot be evaluated without a model call
 * that would then decide how much money to spend, so it is *not* guessed: the
 * caller gets `null`, records the raw text and stops. The accepted shape is the
 * one a plan writer can produce deliberately.
 */
export function parseRepeatCondition(raw: string): RepeatCondition | null {
  const match = REPEAT_SHAPE.exec(raw ?? "");
  if (!match) return null;
  const value = Number(match[3]);
  if (!Number.isFinite(value)) return null;
  return { metric: match[1], op: match[2] as RepeatOperator, value };
}

function holds(condition: RepeatCondition, value: number): boolean {
  switch (condition.op) {
    case ">":
      return value > condition.value;
    case ">=":
      return value >= condition.value;
    case "<":
      return value < condition.value;
    case "<=":
      return value <= condition.value;
    case "==":
      return value === condition.value;
    case "!=":
      return value !== condition.value;
  }
}

export type RepeatReason =
  | "repeat"
  | "budget_exhausted"
  | "rounds_exhausted"
  | "agents_exhausted"
  | "round_failed"
  | "no_selection"
  | "repeat_if_missing"
  | "repeat_if_unparsed"
  | "condition_metric_mismatch"
  | "condition_false";

export interface RepeatDecision {
  repeat: boolean;
  reason: RepeatReason;
  /** One line for the round ledger; never empty, so a stop is always explained. */
  detail: string;
  condition: RepeatCondition | null;
}

export interface RepeatInput {
  /** Raw `repeat_if`, already approved. Empty means "one round only". */
  repeatIf: string;
  selection: RoundSelection;
  /** The round that just closed. */
  round: number;
  maxRounds: number;
  budgetFen: number;
  consumedFen: number;
  failedNodes?: string[];
  /**
   * Approved agent count for the whole run. Optional so callers that only ask
   * "does the condition hold" need not know about the ledger; when both counts are
   * given, a spent agent ceiling is a stop reason of its own.
   */
  maxAgents?: number;
  /** Members already instantiated across every round (the ceiling is whole-run). */
  totalMembers?: number;
}

/**
 * Decide whether another round starts. The order is the contract:
 *
 *  1. money — a run past its budget never spends on another round;
 *  2. rounds — the approved round count is a ceiling, not a target;
 *  3. a failed round — repeating it buys the same failure;
 *  4. selection — no comparable winner means nothing to build on;
 *  5. the condition itself;
 *  6. staffing — a round that would repeat but cannot be staffed is not opened.
 *
 * Staffing is last on purpose. It is a cap on a repeat that the plan already asked
 * for, not a reason on its own: a one-round plan that used its whole agent count
 * has completed, and reporting it as `agents_exhausted` would say it was cut short
 * when it was not. Because this gate never advances the round, the pump cannot
 * open an `open` ledger row that no member will ever fill — which is the failure
 * this ordering exists to prevent.
 */
export function decideRepeat(input: RepeatInput): RepeatDecision {
  const { repeatIf, selection, round, maxRounds, budgetFen, consumedFen } = input;
  const failed = input.failedNodes ?? [];
  const stop = (reason: RepeatReason, detail: string, condition: RepeatCondition | null = null): RepeatDecision => ({
    repeat: false,
    reason,
    detail,
    condition,
  });

  if (budgetFen > 0 && consumedFen >= budgetFen) {
    return stop("budget_exhausted", `预算已用尽（${consumedFen}/${budgetFen} 分），第 ${round} 轮后不再开新轮`);
  }
  if (round >= maxRounds) {
    return stop("rounds_exhausted", `已到批准轮数上限（${round}/${maxRounds}），不再开第 ${round + 1} 轮`);
  }
  if (failed.length > 0) {
    return stop("round_failed", `第 ${round} 轮有节点失败率过半（${failed.join("、")}），重跑同一计划只会重复失败`);
  }
  if (selection.reason !== "ok" || !selection.bestMemberId) {
    const why =
      selection.reason === "ambiguous_metric"
        ? "本轮成员报的指标不一致，没有可比的胜者"
        : "本轮没有任何成员报出可比较的指标，没有可继续的基线";
    return stop("no_selection", `${why}；不重复（重复而无择优等于把同一次实验再做一遍）`);
  }

  // A winner implies a metric; the local makes that explicit for the type system and
  // keeps the checks below readable.
  const metricName = selection.metricName;
  if (!metricName) {
    return stop("no_selection", "本轮没有被选中的指标，无法评估 repeat_if");
  }

  const raw = (repeatIf ?? "").trim();
  if (!raw) {
    return stop("repeat_if_missing", `计划未给 repeat_if，按单轮执行（best 已记录：${metricName}=${selection.value}）`);
  }
  const condition = parseRepeatCondition(raw);
  if (!condition) {
    return stop(
      "repeat_if_unparsed",
      `repeat_if「${raw}」不是「指标 比较 数值」形状，无法机械判定，按不重复处理`,
    );
  }
  if (condition.metric.toLowerCase() !== metricName.toLowerCase()) {
    return stop(
      "condition_metric_mismatch",
      `repeat_if 判定的是 ${condition.metric}，本轮成员报的是 ${metricName}，无法比较`,
      condition,
    );
  }
  if (!holds(condition, selection.value ?? Number.NaN)) {
    return stop(
      "condition_false",
      `repeat_if「${raw}」不成立（${metricName}=${selection.value}），停止于第 ${round} 轮`,
      condition,
    );
  }

  // The plan asked for another round and the condition holds: only now does the
  // agent ceiling mean anything. This is `remaining < 1` spelled with the two
  // numbers the report will quote, so the reader can check it against the ledger.
  const { maxAgents, totalMembers } = input;
  if (maxAgents !== undefined && maxAgents > 0 && totalMembers !== undefined && totalMembers >= maxAgents) {
    return stop(
      "agents_exhausted",
      `repeat_if「${raw}」成立，但 agent 名额已用尽（${totalMembers}/${maxAgents}），第 ${round + 1} 轮无人可派，不再开新轮（预算未必花完）`,
      condition,
    );
  }

  return {
    repeat: true,
    reason: "repeat",
    detail: `repeat_if「${raw}」成立（${metricName}=${selection.value}），best 带入第 ${round + 1} 轮`,
    condition,
  };
}

/** One line describing the selection for the round ledger. */
export function describeSelection(selection: RoundSelection): string {
  if (selection.reason === "no_candidates") {
    return `本轮无成员报出指标（${selection.unscored} 个成员未给 score），未选优`;
  }
  if (selection.reason === "ambiguous_metric") {
    return selection.metricName
      ? `本轮 ${selection.metricName} 的优劣方向不一致，未选优`
      : "本轮成员报的指标名不一致，未选优";
  }
  const direction = selection.higherIsBetter ? "越大越好" : "越小越好";
  return `本轮以 ${selection.metricName}（${direction}）选优：${selection.bestNodeName}#${selection.bestOrdinal} = ${selection.value}（${selection.candidates} 个候选）`;
}
