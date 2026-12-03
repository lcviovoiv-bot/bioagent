/**
 * The swarm report: one deterministic markdown document built from rows that
 * already exist.
 *
 * Determinism is the requirement, not a nicety. The same rows must produce the
 * same bytes on every rebuild, because the report is an artifact the user
 * downloads and cites; a timestamp or a hash-ordered list would make two reads of
 * the same run disagree. So: no clock, no randomness, explicit sort orders, and
 * every number in the text traced to a member row or a round ledger.
 *
 * The other rule is **no invented figures**. A round whose ledger has no metric
 * says "未提供"; a missing winner says "未选优（原因）" with the reason the
 * scheduler actually recorded. A report that quietly fills a gap with an
 * estimate is worse than a short report, because the gap is what tells the user
 * which part of the plan did not run.
 *
 * `not_experimentally_validated` is mandatory whenever the document ranks
 * anything: upstream's own wording is that the scores are the lead's judgments,
 * not experiments. S4 does not run experiments, so it does not get to sound like
 * it did.
 */
import type { SwarmPlan } from "./plan";
import type { EntityLink } from "./blackboard";

export interface ReportRun {
  id: string;
  goal: string;
  status: string;
  maxAgents: number;
  round: number;
  maxRounds: number;
  budgetFen: number;
  consumedFen: number;
  errorCode: string;
}

export interface ReportMember {
  id: string;
  nodeName: string;
  ordinal: number;
  suffix: string;
  role: string;
  round: number;
  status: string;
  errorCode: string;
  consumedFen: number;
}

export interface ReportRound {
  index: number;
  status: string;
  metricJson: string;
  bestMemberId: string | null;
  note: string;
}

export interface BuildSwarmReportInput {
  run: ReportRun;
  plan: SwarmPlan | null;
  /** Parsed `scopeJson`; null/absent renders as "未提供". */
  scope?: Record<string, unknown> | null;
  rounds: ReportRound[];
  members: ReportMember[];
  /** Output of `linkEntities` over the run's notes. */
  links: EntityLink[];
}

/** The marker upstream attaches to every ranked conclusion. */
export const NOT_VALIDATED_MARKER = "not_experimentally_validated";

interface RoundMetric {
  members: number | null;
  errors: number | null;
  failedNodes: string[];
  selection: { reason: string | null; metricName: string | null; value: number | null; candidates: number | null } | null;
  repeat: { repeat: boolean | null; reason: string | null } | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function num(value: unknown): number | null {
  const parsed = Number(value);
  return value === null || value === undefined || !Number.isFinite(parsed) ? null : parsed;
}

function readRoundMetric(json: string): RoundMetric {
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = asRecord(JSON.parse(json || "{}"));
  } catch {
    parsed = null;
  }
  if (!parsed) return { members: null, errors: null, failedNodes: [], selection: null, repeat: null };

  const selection = asRecord(parsed.selection);
  const repeat = asRecord(parsed.repeat);
  const failedNodes = Array.isArray(parsed.failedNodes)
    ? parsed.failedNodes.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];

  return {
    members: num(parsed.members),
    errors: num(parsed.errors),
    failedNodes,
    selection: selection
      ? {
          reason: typeof selection.reason === "string" ? selection.reason : null,
          metricName: typeof selection.metricName === "string" ? selection.metricName : null,
          value: num(selection.value),
          candidates: num(selection.candidates),
        }
      : null,
    repeat: repeat
      ? { repeat: typeof repeat.repeat === "boolean" ? repeat.repeat : null, reason: typeof repeat.reason === "string" ? repeat.reason : null }
      : null,
  };
}

function clip(text: string, max: number): string {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** Markdown table cells cannot contain a raw pipe. */
function cell(text: string): string {
  return clip(text, 240).replace(/\|/g, "\\|") || "—";
}

function label(member: ReportMember): string {
  return `${member.nodeName}#${member.ordinal}`;
}

function byMemberOrder(a: ReportMember, b: ReportMember): number {
  if (a.round !== b.round) return a.round - b.round;
  if (a.nodeName !== b.nodeName) return a.nodeName < b.nodeName ? -1 : 1;
  if (a.ordinal !== b.ordinal) return a.ordinal - b.ordinal;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * "覆盖 N/M" with the reason the run stopped short. The reason order matches the
 * scheduler's gate order (money, then rounds, then the approved ceiling) so a
 * reader can map the line back to `decideRepeat` without guessing.
 */
export function coverageSummary(run: ReportRun, members: ReportMember[]): string {
  const used = members.length;
  if (run.maxAgents <= 0) return `覆盖 ${used}/—（未批准上限）`;

  const reasons: string[] = [];
  const budgetExhausted = run.budgetFen > 0 && run.consumedFen >= run.budgetFen;
  if (budgetExhausted) reasons.push(`预算耗尽：已花 ${run.consumedFen}/${run.budgetFen} 分`);
  if (run.round >= run.maxRounds) reasons.push(`轮数用尽：${run.round}/${run.maxRounds} 轮`);
  // No invented cause: a run that stopped early for another reason (no winner, a
  // failed round, a false repeat_if) gets the plain fact, not "clipped by the cap"
  // — the round notes below say which condition stopped it.
  if (used < run.maxAgents) reasons.push("未跑满承诺数");

  const base = `覆盖 ${Math.min(used, run.maxAgents)}/${run.maxAgents}`;
  if (reasons.length === 0) return `${base}（全部完成）`;
  return `${base}（${reasons.join("；")}）`;
}

/**
 * Human wording for the ledger's reason tokens. The two ceiling stops must read
 * as two different facts — "ran out of money" and "ran out of agents" are not
 * the same stop, and the gap list is where an operator sees which one happened.
 */
const REASON_TEXT: Record<string, string> = {
  no_candidates: "本轮没有成员报出可比较的指标",
  ambiguous_metric: "本轮成员报的指标无法比较",
  budget_exhausted: "预算耗尽，钱不够再开一轮",
  agents_exhausted: "名额用尽：成员数已到上限，条件虽成立但派不出新成员",
};

/**
 * Gaps are derived, never guessed: each entry points at a row that is short
 * (a failed member, a round with no winner, a node that got fewer instances than
 * the plan asked for).
 */
function gaps(input: BuildSwarmReportInput): string[] {
  const { run, plan, rounds, members } = input;
  const out: string[] = [];

  if (!plan) {
    out.push("计划未提供，无法核对计划节点与实际成员的差额");
  } else {
    const tasks = plan.tasks.filter((task) => task.kind === "task");
    for (const task of tasks) {
      // A round's fan-out is compared per round: round 2 deliberately re-creates
      // the same node, so summing across rounds would report a false surplus.
      let widest = 0;
      const byRound = new Map<number, number>();
      for (const member of members) {
        if (member.nodeName !== task.name) continue;
        const count = (byRound.get(member.round) ?? 0) + 1;
        byRound.set(member.round, count);
        if (count > widest) widest = count;
      }
      if (widest < task.count) out.push(`节点「${task.name}」只实例化 ${widest}/${task.count}`);
    }
  }

  const failed = members.filter((member) => member.status === "error");
  if (failed.length > 0) out.push(`${failed.length} 个成员失败：${failed.map(label).join("、")}`);

  const skipped = members.filter((member) => member.status === "skipped");
  if (skipped.length > 0) out.push(`${skipped.length} 个成员被跳过：${skipped.map(label).join("、")}`);

  const unfinished = members.filter((member) => member.status === "queued" || member.status === "running");
  if (unfinished.length > 0) out.push(`${unfinished.length} 个成员在汇总时仍未完成`);

  for (const round of rounds) {
    const metric = readRoundMetric(round.metricJson);
    if (!round.bestMemberId) {
      const reason = metric.selection?.reason ?? "未提供";
      out.push(`第 ${round.index} 轮未选优（${REASON_TEXT[reason] ?? reason}）`);
    }
    if (metric.repeat?.reason === "repeat_if_unparsed") {
      out.push(`第 ${round.index} 轮的 repeat_if 未能机械判定（repeat_if_unparsed）`);
    } else if (metric.repeat?.reason && REASON_TEXT[metric.repeat.reason]) {
      out.push(`第 ${round.index} 轮后未开新轮：${REASON_TEXT[metric.repeat.reason]}`);
    }
  }

  if (run.budgetFen > 0 && run.consumedFen >= run.budgetFen) {
    out.push(`预算已用尽（${run.consumedFen}/${run.budgetFen} 分），不再派发新成员`);
  }
  if (run.round >= run.maxRounds) out.push(`已到批准的轮数上限（${run.maxRounds} 轮）`);

  const entities = input.links.length;
  if (entities === 0) out.push("黑板没有具名实体，跨支连接无法给出");

  return out;
}

function scopeLines(scope: Record<string, unknown> | null | undefined): string[] {
  if (!scope) return ["- 范围：未提供"];
  const keys = Object.keys(scope).sort();
  if (keys.length === 0) return ["- 范围：未提供"];
  return [
    "- 范围：",
    ...keys.map((key) => {
      const value = scope[key];
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return `  - ${key}：${clip(text ?? "", 200) || "—"}`;
    }),
  ];
}

/**
 * Build the report. Pure: same input, same bytes.
 */
export function buildSwarmReport(input: BuildSwarmReportInput): string {
  const { run, rounds, members, links } = input;
  const orderedMembers = [...members].sort(byMemberOrder);
  const orderedRounds = [...rounds].sort((a, b) => a.index - b.index);
  const byId = new Map(orderedMembers.map((member) => [member.id, member]));
  const lines: string[] = [];

  lines.push("# Swarm 汇总报告", "");
  lines.push("## 目标与范围");
  lines.push(`- 目标：${clip(run.goal, 2000) || "未提供"}`);
  lines.push(...scopeLines(input.scope));
  lines.push(`- 运行：${run.id}（状态 ${run.status}）`);
  lines.push("");

  // Coverage first: a report that leads with findings and buries "we ran 41 of
  // 60" is the failure mode this whole section exists to prevent.
  lines.push(`## ${coverageSummary(run, orderedMembers)}`);
  lines.push(
    `- 已跑成员 ${orderedMembers.length} 个，承诺 ${run.maxAgents || "—"} 个；轮次 ${run.round}/${run.maxRounds}；花费 ${run.consumedFen}/${run.budgetFen || "—"} 分`,
  );
  if (run.errorCode) lines.push(`- 运行错误码：${run.errorCode}`);
  lines.push("");

  lines.push("## 逐轮指标与胜者");
  if (orderedRounds.length === 0) {
    lines.push("本运行没有已收轮的账目（未提供）。");
  } else {
    lines.push("| 轮次 | 状态 | 成员 | 失败 | 指标 | 胜者 | 备注 |");
    lines.push("|---|---|---|---|---|---|---|");
    for (const round of orderedRounds) {
      const metric = readRoundMetric(round.metricJson);
      const roundMembers = orderedMembers.filter((member) => member.round === round.index);
      const errors = roundMembers.filter((member) => member.status === "error").length;
      const winner = round.bestMemberId ? byId.get(round.bestMemberId) : undefined;
      const metricText = metric.selection?.metricName
        ? `${metric.selection.metricName}=${metric.selection.value ?? "未提供"}`
        : "未提供";
      const winnerText = winner
        ? label(winner)
        : round.bestMemberId
          ? `${round.bestMemberId}（成员结果未提供）`
          : "未选优";
      lines.push(
        `| ${round.index} | ${cell(round.status)} | ${metric.members ?? (roundMembers.length || "未提供")} | ${metric.errors ?? errors} | ${cell(metricText)} | ${cell(winnerText)} | ${cell(round.note)} |`,
      );
    }
    for (const round of orderedRounds) {
      const metric = readRoundMetric(round.metricJson);
      const winner = round.bestMemberId ? byId.get(round.bestMemberId) : undefined;
      if (winner && metric.selection?.metricName) {
        lines.push(
          `- 第 ${round.index} 轮胜者 ${label(winner)}（成员 ${winner.id}）：${metric.selection.metricName}=${metric.selection.value ?? "未提供"}（候选 ${metric.selection.candidates ?? "未提供"} 个）`,
        );
      }
    }
  }
  lines.push("");

  lines.push("## 跨支实体连接");
  if (links.length === 0) {
    lines.push("黑板没有具名实体（未提供）。");
  } else {
    const cross = links.filter((link) => link.crossBranch);
    if (cross.length === 0) lines.push("未发现跨两个及以上节点的同名实体。");
    for (const link of cross) {
      const claims = link.claims.slice(0, 3).map((claim) => clip(claim, 160));
      const tail = link.claims.length > 3 ? "；…" : "";
      lines.push(
        `- [${(link.types[0] ?? "other").toUpperCase()}] ${link.displayKey} — 在 ${link.nodes.length} 个节点被提到：${link.nodes.join("、")}${claims.length ? `；依据：${claims.join("；")}${tail}` : ""}`,
      );
    }
  }
  lines.push("");

  lines.push("## 失败成员");
  const failed = orderedMembers.filter((member) => member.status === "error");
  if (failed.length === 0) {
    lines.push("无失败成员。");
  } else {
    for (const member of failed) {
      lines.push(
        `- ${member.nodeName} / ordinal ${member.ordinal} / suffix ${member.suffix || "—"} / 错误码 ${member.errorCode || "未提供"}（第 ${member.round} 轮）`,
      );
    }
  }
  lines.push("");

  lines.push("## 缺口清单");
  const gapLines = gaps(input);
  if (gapLines.length === 0) lines.push("未发现缺口。");
  else for (const gap of gapLines) lines.push(`- ${gap}`);
  lines.push("");

  lines.push("## 结论");
  const ranked = orderedRounds.some((round) => Boolean(round.bestMemberId));
  if (ranked) {
    lines.push(
      `${NOT_VALIDATED_MARKER}：以上胜者与数值来自成员自报指标与机械选优，未经实验验证，不能当作实验结论引用。`,
    );
  } else {
    lines.push("本报告没有产生排名或择优结论。");
  }

  return `${lines.join("\n")}\n`;
}
