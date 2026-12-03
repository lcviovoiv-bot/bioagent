/**
 * Swarm 的客户端取数与判定。
 *
 * 这一层只做两件事：把「一次 HTTP 响应」翻译成 UI 能判断的状态，以及把「消息里的
 * ```swarm 围栏」翻译成建计划请求。所有判定都是纯函数，理由很实际 —— 项目没有 DOM
 * 测试基建，能钉住的只有纯函数；把「该显示哪张卡」写进组件里就等于不可测。
 *
 * 不 import 任何服务端模块：`next/server` 进客户端包会直接炸，`run.ts` 虽然纯但也
 * 带着 plan 的整棵 zod 依赖，这里用结构类型把它挡在外面。
 */

import type { MessageKey } from "@/lib/i18n/messages";

/** 一条 swarm 的只读视图（`swarmView` 的子集，按 UI 实际用到的字段）。 */
export interface SwarmMemberViewLike {
  id: string;
  conversationId: string;
  nodeName: string;
  ordinal: number;
  suffix: string;
  role: string;
  round: number;
  status: string;
  resultText: string;
  errorCode: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface SwarmRoundViewLike {
  index: number;
  status: string;
  note: string;
  bestMemberId: string | null;
}

export interface SwarmViewLike {
  id: string;
  parentRunId: string;
  status: string;
  goal: string;
  scope: Record<string, unknown>;
  planRevision: number;
  approvedAt: string | null;
  maxAgents: number;
  concurrency: number;
  maxRounds: number;
  round: number;
  repeatIf: string;
  /** `repeat_if` 是否可被调度器求值；false 且 repeatIf 非空 = 这份计划只会跑一轮。 */
  repeatIfEvaluable?: boolean;
  errorCode: string;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  plan: unknown;
  rounds: SwarmRoundViewLike[];
  members: SwarmMemberViewLike[];
}

export interface SwarmListResponse {
  enabled: boolean;
  caps: { maxAgents: number; maxRounds: number };
  latestRun: { id: string; status: string } | null;
  swarms: SwarmViewLike[];
}

/**
 * 终态：这些状态下这个 swarm 不会再动，可以当「结果」看。
 * 与 `run.ts` 的 `OPEN_SWARM_STATUSES` 取反同义，但这份是给读侧用的：不认识的状态
 * 一律当「还在跑」（宁可多轮询一次，也不要提前宣布结束）。
 */
const TERMINAL = new Set(["done", "error", "cancelled"]);

export function isSwarmTerminal(status: string): boolean {
  return TERMINAL.has(status);
}

/**
 * 这一列该显示哪一个 swarm。
 *
 * 先看还有没有活的（待批准 / 在跑）：用户刚点了批准就该看见成员，而不是上一次跑完的
 * 结果。同状态下取最新 —— 列表本来就是创建倒序，这里再排一次是为了不依赖调用方顺序。
 */
export function pickSwarm(swarms: readonly SwarmViewLike[]): SwarmViewLike | null {
  if (swarms.length === 0) return null;
  const live = swarms.filter((swarm) => !isSwarmTerminal(swarm.status));
  const pool = live.length > 0 ? live : swarms;
  return pool.reduce((newest, swarm) => (swarm.createdAt > newest.createdAt ? swarm : newest));
}

export type SwarmDockMode = "empty" | "approve" | "agents" | "results";

/**
 * 卡片模式：
 * - `approve`：还没批准 —— 只画计划与成本，不画成员（成员在批准后 dispatch 才存在）；
 * - `agents`：批准后到收轮前 —— 画成员树与 steering；
 * - `results`：终态 —— 画汇总与每个成员的答案。
 */
export function swarmDockMode(swarm: SwarmViewLike | null): SwarmDockMode {
  if (!swarm) return "empty";
  if (swarm.status === "awaiting_approval" || swarm.status === "planning") return "approve";
  if (isSwarmTerminal(swarm.status)) return "results";
  return "agents";
}

/** 运行中要不要继续轮询：待批准不用（它只会被用户推进），终态更不用。 */
export function shouldPollSwarm(swarm: SwarmViewLike | null): boolean {
  if (!swarm) return false;
  return swarm.status === "running" || swarm.status === "paused" || swarm.status === "synthesizing";
}

/**
 * 从消息里取最后一条 ```swarm 围栏正文。
 *
 * 只认助手消息：用户自己贴一段计划不该触发「按此计划开跑」。取最后一条而不是第一条，
 * 是因为多轮对话里计划会被重写，用户按的是眼前这一个。
 */
export function planFenceOf(messages: readonly { role: string; content: string }[]): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message || message.role !== "assistant" || typeof message.content !== "string") continue;
    const fence = lastSwarmFence(message.content);
    if (fence !== null) return fence;
  }
  return null;
}

/** 一个字符串里最后一个 ```swarm 围栏的正文（不含围栏行本身）。 */
export function lastSwarmFence(text: string): string | null {
  const open = /^[ \t]*```swarm[ \t]*$/gm;
  let start = -1;
  for (let match = open.exec(text); match !== null; match = open.exec(text)) start = match.index + match[0].length;
  if (start < 0) return null;
  const rest = text.slice(start);
  const close = /^[ \t]*```[ \t]*$/m.exec(rest);
  if (!close) return null;
  // 两侧各去掉一个换行：它属于围栏定界符，不属于正文（否则 JSON 文本尾部多一个 \n，
  // 与原样比对时永远差一个字符）。
  return rest
    .slice(0, close.index)
    .replace(/^\r?\n/, "")
    .replace(/\r?\n$/, "");
}

/**
 * 建计划请求体。
 *
 * `goal` 必须是这次任务的目标：计划本身没有目标字段，服务端也不从计划里猜。
 * 正文直接交给服务端解析（`readCreatePlan` 接受对象或 JSON 文本），这里不重复实现
 * 一遍 zod —— 两份校验器必然漂移，而服务端那份才是写入口径。
 */
export function planBodyFromFence(input: { goal: string; fence: string }): {
  ok: boolean;
  body?: { goal: string; plan: string };
  code?: string;
} {
  const goal = input.goal.trim();
  if (!goal) return { ok: false, code: "goal_missing" };
  const plan = input.fence.trim();
  if (!plan) return { ok: false, code: "plan_missing" };
  return { ok: true, body: { goal, plan } };
}

/** 列表响应的最小校验：形状不对就当「没有 swarm」，不让半份数据进渲染。 */export function readSwarmList(body: unknown): SwarmListResponse | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Partial<SwarmListResponse>;
  if (!Array.isArray(record.swarms)) return null;
  const caps = record.caps;
  if (!caps || typeof caps.maxAgents !== "number" || typeof caps.maxRounds !== "number") return null;
  return {
    enabled: record.enabled === true,
    caps: { maxAgents: caps.maxAgents, maxRounds: caps.maxRounds },
    latestRun:
      record.latestRun && typeof record.latestRun.id === "string"
        ? { id: record.latestRun.id, status: String(record.latestRun.status ?? "") }
        : null,
    swarms: record.swarms as SwarmViewLike[],
  };
}

/**
 * 错误码 → 词条键。
 *
 * UI 不再显示裸码：`run_not_terminal` 恰好是**普通聊天会话最常见的一屏**（聊天一轮只产出
 * Message、不产出 AgentRun），用户既看不懂也修不了。码本身仍留在 `data-swarm-dock-error`
 * 上供测试与诊断，正文只给人读的那句。
 */
const SWARM_ERROR_KEYS = {
  run_not_terminal: "swarm.err.runNotTerminal",
  goal_missing: "swarm.err.goalMissing",
  swarm_disabled: "swarm.err.swarmDisabled",
  runner_unavailable: "swarm.err.runnerUnavailable",
  decompose_unavailable: "swarm.err.runnerUnavailable",
  decompose_failed: "swarm.err.decomposeFailed",
  not_json: "swarm.err.planRejected",
  schema_invalid: "swarm.err.planRejected",
  unknown_reference: "swarm.err.planRejected",
  agents_over_cap: "swarm.err.agentsOverCap",
  rounds_out_of_range: "swarm.err.roundsOutOfRange",
  plan_missing: "swarm.err.planMissing",
  plan_unparsable: "swarm.err.planUnparsable",
  report_failed: "swarm.err.reportFailed",
  // 状态类：用户按了一个「现在不能按」的按钮。这三条以前直接印在卡片上（等宽字体，
  // `invalid_state`），读起来像崩溃日志；码本身仍留在 `data-swarm-*-error` 上。
  invalid_state: "swarm.err.invalidState",
  plan_revision_stale: "swarm.err.planRevisionStale",
  invalid_scope: "swarm.err.invalidScope",
  swarm_not_running: "swarm.err.swarmNotRunning",
  swarm_already_open: "swarm.err.swarmAlreadyOpen",
  steer_empty: "swarm.err.steerEmpty",
  steer_too_long: "swarm.err.steerTooLong",
  goal_too_long: "swarm.err.goalTooLong",
  invalid_proposals: "swarm.err.invalidProposals",
  tournament_unavailable: "swarm.err.tournamentUnavailable",
  // 基础设施类：都不是用户的操作问题，也都不是「原地点一次」能解决的，所以直接说
  // 发生了什么、还有什么保留着。
  swarm_unavailable: "swarm.err.unavailable",
  not_found: "swarm.err.notFound",
  // 停止原因（写进 `SwarmRun.errorCode`，不是请求错误）：报告区把它当「为什么停」显示。
  budget_exhausted: "swarm.err.budgetExhausted",
  agent_ceiling: "swarm.err.agentCeiling",
  network_error: "swarm.err.network",
} satisfies Record<string, MessageKey>;

export function swarmErrorKey(code: string): MessageKey {
  return (SWARM_ERROR_KEYS as Record<string, MessageKey>)[code] ?? "swarm.err.unknown";
}

/**
 * 轮询的「有没有推进」指纹。
 *
 * 只认会变的三个维度：状态、轮次、成员数。定时字段、错误码、时间戳抖动都不该算推进——
 * 否则每一拍都会被当成「有新变化」，退避永远回基线，等于固定间隔。
 */
export function swarmProgressKey(swarm: SwarmViewLike | null): string {
  if (!swarm) return "";
  return `${swarm.status}:${swarm.round}:${swarm.members.length}`;
}

/**
 * 轮询节奏：基线与上游 child-tree（30s）相比更短 —— 我们是自己踢 pump，看得见变化。
 * 但「看得见变化」不等于每 3s 都问一次：成员在跑模型时状态十几拍不动，固定间隔只会在
 * 那段时间白烧 pump + GET。有推进立刻回基线，没推进逐步放大到封顶。
 */
export const POLL_BASE_MS = 3000;
export const POLL_MAX_MS = 15000;
const POLL_GROWTH = 1.7;

/** 下一拍等多久。纯函数，便于把「放大 / 封顶 / 回基线」钉在测试里。 */
export function nextPollDelay(currentMs: number, progressed: boolean): number {
  if (progressed) return POLL_BASE_MS;
  if (!Number.isFinite(currentMs) || currentMs < POLL_BASE_MS) return POLL_BASE_MS;
  return Math.min(Math.round(currentMs * POLL_GROWTH), POLL_MAX_MS);
}

/** 报告响应（`GET /api/agent-runs/[id]/swarm/[swarmId]/report`）。 */
export interface SwarmReport {
  reportText: string;
  /** 发布出来的文件 id；`null` 表示文本有、发布失败（pump 另行记录）。 */
  summaryFileId: string | null;
  coverage: string;
}

/**
 * 报告的读侧校验：`reportText` 为空就当没拿到。
 *
 * 服务端「还没生成」是 409 `report_pending` 而不是空 200，正是为了让这里能区分
 * 「没写完」和「写完但是空的」——后者是 bug，渲染成空白结果区会被当成成功。
 */
export function readSwarmReport(body: unknown): SwarmReport | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (typeof record.reportText !== "string" || record.reportText.trim() === "") return null;
  return {
    reportText: record.reportText,
    summaryFileId: typeof record.summaryFileId === "string" ? record.summaryFileId : null,
    coverage: typeof record.coverage === "string" ? record.coverage : "",
  };
}

/* ------------------------------------------------------------------ *
 * 互评（锦标赛）的读侧
 *
 * 这一栏之所以必须由界面读出来：`POST .../tournament` 是唯一会产生
 * `SwarmIdea` / `SwarmComparison` 的入口，而它此前没有任何调用方。也就是说这条链
 * 在界面上是死的 —— 没有一段代码能让账本从空变成非空。所以这里除了渲染，还要能
 * 发起一次 pass，且**只由用户点**（批评与裁决都是真实模型花费）。
 * ------------------------------------------------------------------ */

export interface TournamentIdea {
  id: string;
  round: number;
  revision: number;
  text: string;
  status: string;
}

export interface TournamentComparison {
  id: string;
  aId: string;
  bId: string;
  winner: "a" | "b" | "tie";
  rationale: string;
}

export interface TournamentTallyEntry {
  ideaId: string;
  wins: number;
  losses: number;
  ties: number;
  comparisons: number;
}

/**
 * `GET /api/agent-runs/[id]/swarm/[swarmId]/tournament` 的视图。
 *
 * 不派生任何评分：响应里本来就没有 `elo`，`eloAvailable` 只回答「够不够格被称为
 * 有依据的排名」。界面拿它决定说「账本可复核」还是「只按胜场排，不叫评分」。
 */
export interface TournamentView {
  ideas: TournamentIdea[];
  comparisons: TournamentComparison[];
  tally: { rankedBy: "wins"; entries: TournamentTallyEntry[] };
  ledger: { count: number; withRationale: number; ideasCovered: number };
  eloAvailable: boolean;
}

const WINNER_SET: ReadonlySet<string> = new Set(["a", "b", "tie"]);

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * 读侧校验：三块账本（提案 / 比较 / 排名）缺一块就整份当作没拿到。
 *
 * 不做「有提案就先画提案」的降级：排名与账本是同一份数据的两种视图，只画一半会让
 * 「已比较 0 次」看起来像结论，而真相是响应坏了。
 */
export function readTournament(body: unknown): TournamentView | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.ideas) || !Array.isArray(record.comparisons)) return null;
  const tally = record.tally as Record<string, unknown> | undefined;
  const ledger = record.ledger as Record<string, unknown> | undefined;
  if (!tally || !Array.isArray(tally.entries)) return null;
  if (!ledger || typeof ledger.count !== "number") return null;

  const ideas: TournamentIdea[] = [];
  for (const item of record.ideas) {
    if (!item || typeof item !== "object") return null;
    const idea = item as Record<string, unknown>;
    if (typeof idea.id !== "string" || !idea.id) return null;
    ideas.push({
      id: idea.id,
      round: num(idea.round),
      revision: num(idea.revision),
      text: typeof idea.text === "string" ? idea.text : "",
      status: typeof idea.status === "string" ? idea.status : "",
    });
  }

  const comparisons: TournamentComparison[] = [];
  for (const item of record.comparisons) {
    if (!item || typeof item !== "object") return null;
    const comparison = item as Record<string, unknown>;
    if (typeof comparison.id !== "string") return null;
    if (typeof comparison.aId !== "string" || typeof comparison.bId !== "string") return null;
    if (typeof comparison.winner !== "string" || !WINNER_SET.has(comparison.winner)) return null;
    comparisons.push({
      id: comparison.id,
      aId: comparison.aId,
      bId: comparison.bId,
      winner: comparison.winner as "a" | "b" | "tie",
      rationale: typeof comparison.rationale === "string" ? comparison.rationale : "",
    });
  }

  const entries: TournamentTallyEntry[] = [];
  for (const item of tally.entries) {
    if (!item || typeof item !== "object") return null;
    const entry = item as Record<string, unknown>;
    if (typeof entry.ideaId !== "string" || !entry.ideaId) return null;
    entries.push({
      ideaId: entry.ideaId,
      wins: num(entry.wins),
      losses: num(entry.losses),
      ties: num(entry.ties),
      comparisons: num(entry.comparisons),
    });
  }

  return {
    ideas,
    comparisons,
    tally: { rankedBy: "wins", entries },
    ledger: {
      count: num(ledger.count),
      withRationale: num(ledger.withRationale),
      ideasCovered: num(ledger.ideasCovered),
    },
    eloAvailable: record.eloAvailable === true,
  };
}

/** 仍在场上的提案：改版（revised）与被丢弃（dropped）的不会进入下一次比较。 */
export function activeIdeaCount(ideas: readonly TournamentIdea[]): number {
  return ideas.filter((idea) => idea.status !== "revised" && idea.status !== "dropped").length;
}

/**
 * 再发一次 pass 时真正要新提交的提案。
 *
 * 按**正文完全相同**去重：`createIdeas` 是把文本原样写库的，所以同一条成员答案重发
 * 一次就会在账本里多出一份一模一样的提案（服务端没有按文本去重，只有比较是幂等的）。
 */
export function freshProposals(
  proposals: readonly { text: string; proposerMemberId: string | null }[],
  ideas: readonly TournamentIdea[],
): { text: string; proposerMemberId: string | null }[] {
  const seen = new Set(ideas.map((idea) => idea.text));
  return proposals.filter((proposal) => !seen.has(proposal.text));
}

/**
 * 一次 pass 的花费上界：每份在场提案一次批评，两两一次裁决（单循环）。
 *
 * 只是上界：服务端有调用预算（默认 40 次），超出的批评/对局会进 `skipped` 而不是
 * 偷偷继续花钱。界面上写「N 次批评 + M 次裁决」而不是「大概几十次」，是因为这个数
 * 决定用户点不点 —— 含糊的估价比不估更糟。
 */
export function tournamentCost(input: { existingActive: number; fresh: number }): {
  ideas: number;
  critiques: number;
  pairs: number;
} {
  const active = Math.max(0, Math.trunc(input.existingActive) || 0);
  const fresh = Math.max(0, Math.trunc(input.fresh) || 0);
  const ideas = active + fresh;
  const pairs = ideas < 2 ? 0 : (ideas * (ideas - 1)) / 2;
  return { ideas, critiques: ideas, pairs };
}

/** 提案在账本里的一句话标题：第一行前 `max` 字（列表只有 320px 宽）。 */
export function ideaLabel(text: string, max = 60): string {
  const line = text.split(/\r?\n/).find((part) => part.trim().length > 0) ?? "";
  const flat = line.replace(/\s+/g, " ").trim();
  const chars = Array.from(flat);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : flat;
}
