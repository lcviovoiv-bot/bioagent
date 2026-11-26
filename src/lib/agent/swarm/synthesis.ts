/**
 * Swarm synthesis: the report as a pure function.
 *
 * The report is the one place where a run's whole history is read by a human, so
 * the failures that matter here are failures of honesty, not of formatting:
 *
 * - **Every number is quoted from the ledger.** A round's member/error counts and
 *   the winning value come from `metricJson`; the spend comes from the run's
 *   `consumedJson`. Nothing is recomputed from `resultText`, so a report can never
 *   contain a figure that no member actually reported.
 * - **No winner means no winner.** A round that selected nothing (or whose metric
 *   was ambiguous) is reported as 未选优 with the machine reason attached. Earlier
 *   rounds' winners and failed members are never promoted to fill the gap.
 * - **Nothing is swallowed.** Failed nodes, failed members, plan nodes the approved
 *   ceiling trimmed, and the reason the run stopped are all sections that are
 *   written even when empty (as an explicit "无").
 * - **The stop is explained in the run's own words.** `RepeatReason` is a closed
 *   set; an unfamiliar reason is printed as "未记录" with the raw value, never
 *   translated into a stop reason we did not actually observe.
 *
 * Nothing here performs I/O: `synthesize.ts` loads the ledger, calls this, and
 * writes the bytes. That split is what lets the report's wording and arithmetic be
 * tested without a database.
 */
import { coverageNote } from "./schedule";
import {
  describeSelection,
  type RepeatReason,
  type RoundSelection,
  type SelectionReason,
} from "./select";
import type { SwarmPlan } from "./plan";

/** How much of one member's result the report may quote before it must say it cut. */
export const MAX_RESULT_CHARS = 4000;

/** What the ledger holds for one round's `metricJson`. */
export interface SynthesisSelection {
  /** `unknown` means the ledger's value was not one this build recognises. */
  reason: SelectionReason | "unknown";
  metricName: string | null;
  higherIsBetter: boolean | null;
  value: number | null;
  candidates: number;
  unscored: number;
}

export interface SynthesisRoundMetric {
  members: number;
  errors: number;
  failedNodes: string[];
  selection: SynthesisSelection;
  repeat: { repeat: boolean; reason: RepeatReason | "unknown" };
}

export interface SynthesisRound {
  index: number;
  status: string;
  note: string;
  bestMemberId: string | null;
  metric: SynthesisRoundMetric;
}

export interface SynthesisMember {
  id: string;
  nodeName: string;
  ordinal: number;
  round: number;
  status: string;
  resultText: string;
  errorCode: string;
  consumedFen: number;
  traceJson: string;
}

export interface SynthesisInput {
  goal: string;
  plan: SwarmPlan | null;
  approved: { maxAgents: number; maxRounds: number; concurrency: number; budgetFen: number };
  repeatIf: string;
  errorCode: string;
  rounds: SynthesisRound[];
  members: SynthesisMember[];
  /** Member rows across every round — the denominator's numerator in 覆盖 N/M. */
  instantiated: number;
  consumedFen: number;
}

/** Structured companion to the markdown; small enough for artifact metadata. */
export interface SynthesisSummary {
  coverage: string;
  rounds: number;
  stopReason: RepeatReason | null;
  stopDetail: string;
  /** The final round's selection, quoted from its ledger. */
  selection:
    | (SynthesisSelection & { bestMemberId: string | null })
    | null;
  best: {
    memberId: string;
    nodeName: string;
    ordinal: number;
    round: number;
    metricName: string | null;
    value: number | null;
  } | null;
  members: number;
  failedMembers: number;
  failedNodes: { round: number; node: string }[];
  consumedFen: number;
  budgetFen: number;
  chars: number;
}

export interface SynthesisOutput {
  markdown: string;
  summary: SynthesisSummary;
}

/** Chinese label for every mechanically possible stop. Keys are the contract. */
export const REPEAT_REASON_TEXT: Record<RepeatReason, string> = {
  repeat: "repeat_if 成立，本应继续下一轮",
  budget_exhausted: "预算已用尽，不再开新轮",
  rounds_exhausted: "已到批准轮数上限，不再开新轮",
  round_failed: "本轮有节点失败率过半，重跑同一计划只会重复失败",
  no_selection: "本轮没有可比较的胜者，没有可继续的基线",
  repeat_if_missing: "计划未给 repeat_if，按单轮执行",
  repeat_if_unparsed: "repeat_if 不是「指标 比较 数值」形状，无法机械判定",
  condition_metric_mismatch: "repeat_if 判定的指标与本轮报告的指标不一致，无法比较",
  condition_false: "repeat_if 不成立，按条件停止",
  // Names the ceiling, not the money: the round was not cut short by a failed
  // experiment, there was simply no agent left to open another one with.
  agents_exhausted: "批准的 agent 名额已全部实例化，条件虽成立也无法再开一轮",
};

const REPEAT_REASONS = new Set<string>(Object.keys(REPEAT_REASON_TEXT));
const SELECTION_REASONS = new Set<string>(["ok", "no_candidates", "ambiguous_metric"]);

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseObject(raw: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(raw || "{}")) ?? {};
  } catch {
    return {};
  }
}

function intOr(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) ? n : fallback;
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

/**
 * Read one round's `metricJson` into the shape the report needs.
 *
 * Malformed input degrades to "nothing was recorded" (`unknown` reason, zero
 * counts) instead of throwing: a corrupt ledger must produce a report that says
 * so, not a 500 that hides the whole run.
 */
export function readRoundMetric(metricJson: string): SynthesisRoundMetric {
  const parsed = parseObject(metricJson);
  const selection = asRecord(parsed.selection) ?? {};
  const repeat = asRecord(parsed.repeat) ?? {};
  const reason = selection.reason;
  const repeatReason = repeat.reason;

  return {
    members: Math.max(0, intOr(parsed.members, 0)),
    errors: Math.max(0, intOr(parsed.errors, 0)),
    failedNodes: stringArray(parsed.failedNodes),
    selection: {
      reason: typeof reason === "string" && SELECTION_REASONS.has(reason) ? (reason as SelectionReason) : "unknown",
      metricName: typeof selection.metricName === "string" ? selection.metricName : null,
      higherIsBetter: typeof selection.higherIsBetter === "boolean" ? selection.higherIsBetter : null,
      value: numberOrNull(selection.value),
      candidates: Math.max(0, intOr(selection.candidates, 0)),
      unscored: Math.max(0, intOr(selection.unscored, 0)),
    },
    repeat: {
      repeat: repeat.repeat === true,
      reason: typeof repeatReason === "string" && REPEAT_REASONS.has(repeatReason) ? (repeatReason as RepeatReason) : "unknown",
    },
  };
}

/**
 * Why the run stopped, in the ledger's terms.
 *
 * The last closed round's own `repeat.reason` is authoritative: the pump wrote it
 * at the moment it decided not to open another round. Only when that round asked
 * to continue do we fall back to the run-level facts that stopped it (budget,
 * round ceiling). If none of those apply, the answer is `null` — "未记录" — rather
 * than a guess.
 */
export function deriveStopReason(input: SynthesisInput): { reason: RepeatReason | null; detail: string } {
  const last = input.rounds[input.rounds.length - 1];
  if (!last) return { reason: null, detail: "运行没有已结算的轮次，停止原因无从判断" };

  const repeat = last.metric.repeat;
  if (repeat.reason !== "unknown" && !repeat.repeat) {
    return { reason: repeat.reason, detail: `第 ${last.index} 轮账本记录：${REPEAT_REASON_TEXT[repeat.reason]}` };
  }
  if (input.errorCode === "budget_exhausted") {
    const budget = input.approved.budgetFen > 0 ? `${input.consumedFen}/${input.approved.budgetFen} 分` : "未设运行预算";
    return { reason: "budget_exhausted", detail: `第 ${last.index} 轮后预算用尽（花费 ${budget}）` };
  }
  if (last.index >= input.approved.maxRounds) {
    return {
      reason: "rounds_exhausted",
      detail: `已到批准轮数上限（${last.index}/${input.approved.maxRounds}），第 ${last.index} 轮后不再开新轮`,
    };
  }
  if (repeat.repeat) {
    return {
      reason: null,
      detail: `第 ${last.index} 轮账本要求继续，但运行停在合成阶段且未记录原因（errorCode="${input.errorCode}"）`,
    };
  }
  return { reason: null, detail: `第 ${last.index} 轮账本没有可识别的停止原因（raw="${repeat.reason}"）` };
}

function oneLine(value: string): string {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function truncate(text: string, max: number): { text: string; truncated: boolean; chars: number } {
  const points = Array.from(text);
  if (points.length <= max) return { text, truncated: false, chars: points.length };
  return { text: points.slice(0, max).join(""), truncated: true, chars: points.length };
}

function selectionLine(round: SynthesisRound, members: SynthesisMember[]): string {
  const selection = round.metric.selection;
  if (round.status === "open") {
    return `第 ${round.index} 轮尚未结算，账本没有选优记录（未选优）`;
  }
  if (selection.reason === "unknown") {
    return "账本记录的选优结果无法识别（未选优）";
  }
  const best = round.bestMemberId ? members.find((m) => m.id === round.bestMemberId) : undefined;
  if (selection.reason === "ok" && !best) {
    return `账本记录选优成功，但胜者成员 ${round.bestMemberId ?? "(null)"} 不在成员表中，无法核对`;
  }
  const view: RoundSelection = {
    reason: selection.reason,
    metricName: selection.metricName,
    higherIsBetter: selection.higherIsBetter,
    bestMemberId: round.bestMemberId,
    bestNodeName: best?.nodeName ?? null,
    bestOrdinal: best?.ordinal ?? null,
    value: selection.value,
    candidates: selection.candidates,
    unscored: selection.unscored,
  };
  return describeSelection(view);
}

/** Plan nodes for which fewer instances exist than the plan declared. */
function planGaps(input: SynthesisInput): { node: string; planned: number; actual: number }[] {
  if (!input.plan || input.members.length === 0) return [];
  const actual = new Map<string, number>();
  for (const member of input.members) {
    if (member.round !== 1) continue;
    actual.set(member.nodeName, (actual.get(member.nodeName) ?? 0) + 1);
  }
  const gaps: { node: string; planned: number; actual: number }[] = [];
  for (const task of input.plan.tasks) {
    if (task.kind !== "task") continue;
    const have = actual.get(task.name) ?? 0;
    if (have < task.count) gaps.push({ node: task.name, planned: task.count, actual: have });
  }
  return gaps;
}

/**
 * Render the report and its structured summary.
 *
 * Section order is fixed so a client can rely on it: title/header, 结论, 逐轮记录,
 * 最终结果, 失败与缺口, 停止原因.
 */
export function synthesizeReport(input: SynthesisInput): SynthesisOutput {
  const { approved, rounds, members, instantiated, consumedFen } = input;
  const budgetFen = approved.budgetFen;
  const stop = deriveStopReason(input);
  const last = rounds[rounds.length - 1];
  const lastBest = last?.bestMemberId ? members.find((m) => m.id === last.bestMemberId) : undefined;

  const coverage = coverageNote(approved.maxAgents, instantiated);
  const spend = budgetFen > 0 ? `花费 ${consumedFen}/${budgetFen} 分` : `花费 ${consumedFen}/— 分（未设运行预算）`;

  const lines: string[] = [];
  lines.push(`# ${oneLine(input.goal)}`, "");
  lines.push(`${coverage}｜${rounds.length} 轮｜${spend}`, "");

  // 结论 — the last round only. No earlier winner, no "best effort" substitute.
  lines.push("## 结论", "");
  if (!last) {
    lines.push("运行没有已结算的轮次，因此没有结论。", "");
  } else if (!lastBest) {
    // An open final round is a run that stopped before its last round closed;
    // saying "no winner" is right, but naming a machine reason would be inventing
    // a selection that never happened.
    const reason = last.status === "open" ? "轮次尚未结算" : last.metric.selection.reason;
    lines.push(`本轮未选出胜者：${reason}（${selectionLine(last, members)}）。`);
    lines.push("");
    lines.push("没有胜者就是没有胜者：本报告不使用失败成员或其它轮次的结果充当结论。", "");
  } else {
    const metric = last.metric.selection;
    const direction = metric.higherIsBetter === null ? "" : metric.higherIsBetter ? "，越大越好" : "，越小越好";
    const value = metric.metricName && metric.value !== null ? `，${metric.metricName}=${metric.value}${direction}` : "";
    lines.push(`第 ${last.index} 轮胜者：${lastBest.nodeName}#${lastBest.ordinal}${value}。`);
    if (lastBest.status !== "done") {
      lines.push("", `注意：该成员在账本中的状态是 ${lastBest.status}，结论所依据的结果并不完整。`);
    }
    lines.push("");
  }

  // 逐轮记录 — every round, including the ones that failed or selected nothing.
  lines.push("## 逐轮记录", "");
  if (rounds.length === 0) {
    lines.push("（账本中没有任何轮次）", "");
  }
  for (const round of rounds) {
    lines.push(`### 第 ${round.index} 轮（${round.status || "unknown"}）`);
    lines.push(`- 成员 ${round.metric.members} 个，失败 ${round.metric.errors} 个`);
    lines.push(`- ${selectionLine(round, members)}`);
    const repeat = round.metric.repeat;
    const repeatText = repeat.reason === "unknown" ? `未记录（raw 缺失）` : `${REPEAT_REASON_TEXT[repeat.reason]}（${repeat.reason}）`;
    lines.push(`- 决策：${repeat.repeat ? "继续" : "停止"}——${repeatText}`);
    if (round === last && repeat.repeat && stop.reason) {
      // The round wanted another one; the run did not get it. Say both, so the
      // "继续" above cannot be read as "another round actually ran".
      lines.push(`- 运行实际停在：${stop.reason}（见「停止原因」）`);
    }
    if (round.note.trim()) lines.push(`- 账本：${oneLine(round.note)}`);
    lines.push("");
  }

  // 最终结果 — the last round's winner text, quoted and truncation-marked.
  lines.push("## 最终结果", "");
  if (!last) {
    lines.push("没有已结算的轮次，没有最终结果。", "");
  } else if (!lastBest) {
    lines.push(`第 ${last.index} 轮未选出胜者，没有可以展示的最终结果（未用其它轮次或失败成员补齐）。`, "");
  } else {
    const metric = last.metric.selection;
    const heading = metric.metricName && metric.value !== null ? `（${metric.metricName}=${metric.value}）` : "";
    lines.push(`第 ${last.index} 轮 ${lastBest.nodeName}#${lastBest.ordinal}${heading}：`, "");
    const body = lastBest.resultText.trim();
    if (!body) {
      lines.push("（该成员没有结果文本）", "");
    } else {
      const cut = truncate(body, MAX_RESULT_CHARS);
      lines.push(cut.text, "");
      if (cut.truncated) {
        lines.push(
          `（已截断：显示前 ${MAX_RESULT_CHARS} 字，原文 ${cut.chars} 字，完整内容见成员 ${lastBest.id} 的 resultText）`,
          "",
        );
      }
    }
  }

  // 失败与缺口 — failed nodes, failed members, nodes the ceiling trimmed.
  const failedNodes = rounds.flatMap((round) => round.metric.failedNodes.map((node) => ({ round: round.index, node })));
  const failedMembers = members.filter((member) => member.status === "error");
  const gaps = planGaps(input);
  lines.push("## 失败与缺口", "");
  if (failedNodes.length === 0 && failedMembers.length === 0 && gaps.length === 0) {
    lines.push("无失败节点，无失败成员，计划节点均按批准数量实例化。", "");
  } else {
    for (const item of failedNodes) lines.push(`- 失败节点：第 ${item.round} 轮 ${item.node}（失败率过半）`);
    for (const member of failedMembers) {
      lines.push(`- 失败成员：第 ${member.round} 轮 ${member.nodeName}#${member.ordinal}（errorCode=${member.errorCode || "unknown"}）`);
    }
    for (const gap of gaps) lines.push(`- 计划缺口：${gap.node} 计划 ${gap.planned} 个实例，实际 ${gap.actual} 个`);
    lines.push("");
  }

  // 停止原因 — the closed set, or an explicit "未记录".
  lines.push("## 停止原因", "");
  if (stop.reason) {
    lines.push(`${REPEAT_REASON_TEXT[stop.reason]}（${stop.reason}）：${stop.detail}`, "");
  } else {
    lines.push(`未记录：${stop.detail}`, "");
  }

  const markdown = lines.join("\n");
  const summary: SynthesisSummary = {
    coverage,
    rounds: rounds.length,
    stopReason: stop.reason,
    stopDetail: stop.detail,
    selection: last ? { ...last.metric.selection, bestMemberId: last.bestMemberId } : null,
    best: lastBest && last
      ? {
          memberId: lastBest.id,
          nodeName: lastBest.nodeName,
          ordinal: lastBest.ordinal,
          round: last.index,
          metricName: last.metric.selection.metricName,
          value: last.metric.selection.value,
        }
      : null,
    members: members.length,
    failedMembers: failedMembers.length,
    failedNodes,
    consumedFen,
    budgetFen,
    chars: markdown.length,
  };

  return { markdown, summary };
}
