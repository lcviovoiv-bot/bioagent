/**
 * 锦标赛（合同 §六 #3/#4）：配对、批评解析、比较解析、计分与账本摘要。
 *
 * 这个模块只做纯计算，不碰数据库、不调模型。把「算」和「花钱」分开，是为了让
 * 排名规则可以被 33 条路径反复验证，而不必为每条断言起一次 run。
 *
 * 三条口径写死在这里，别处不许重解释：
 *
 * 1. **没有比较账本就没有排名**。`rankedBy` 的字段名是 `wins`，本模块不产出任何
 *    叫 `elo` / `rating` 的数值。Elo 是上游的营销词，我们只承诺「比较过几次、
 *    每次为什么这么判」。UI 能不能显示 Elo 由 `eloAvailable` 单点决定。
 * 2. **解析失败就是失败**。模型回了一段散文时，绝不从里面抠出「像批评的句子」
 *    当结果——那等于把最需要审计的一步交给正则。宁可这一条记为 skipped，也
 *    不能让一段无法归属到具体句子的文字进入账本。
 * 3. **tie 不是胜**。平局只累加 `ties`，不累加 `wins`；否则「和谁都没分出胜负」
 *    会被展示成「赢过所有人」。
 */
import type { SwarmIdeaView, SwarmComparisonView } from "./tournament-store";

export interface Pairing {
  /** 字典序在前的一方。配对与落库都用这个方向，账本因此只有一种写法。 */
  a: string;
  b: string;
}

/** 轮空占位符：奇数个提案时固定补一个，保证每轮人数为偶数，谁轮空由轮转决定。 */
const BYE = "__bye__";

/**
 * 确定性轮转配对（circle method）。
 *
 * 为什么不用随机/洗牌：同一个 run 重跑一次锦标赛，账本应该能对上。随机配对会让
 * 「第 3 次比较的对手是谁」不可复现，账本就失去了审计价值。排序后输入顺序也不
 * 影响结果，两个 worker 算出来的对局清单必然相同。
 *
 * n 条提案跑满单循环共 n(n-1)/2 局（n=3 → 3，n=4 → 6，n=5 → 10），已经是
 * 「每对至少碰一次」的上界；再多打就是重复对局，只会放大同一个判断。
 */
export function planPairings(ideaIds: string[]): Pairing[] {
  const unique = Array.from(new Set(ideaIds.filter((id) => typeof id === "string" && id.length > 0))).sort();
  if (unique.length < 2) return [];

  const players = [...unique];
  if (players.length % 2 === 1) players.push(BYE);
  const size = players.length;
  const rounds = size - 1;
  const half = size / 2;
  const out: Pairing[] = [];
  const seen = new Set<string>();

  for (let round = 0; round < rounds; round++) {
    for (let i = 0; i < half; i++) {
      const left = players[i];
      const right = players[size - 1 - i];
      if (left === BYE || right === BYE) continue;
      const [a, b] = left < right ? [left, right] : [right, left];
      const key = `${a}\u0000${b}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ a, b });
    }
    // 固定第 0 位，其余顺时针轮转一位。
    const last = players.pop();
    if (last === undefined) break;
    players.splice(1, 0, last);
  }
  return out;
}

export type CritiqueSeverity = "blocker" | "major" | "minor";

export interface CritiqueIssue {
  claim: string;
  severity: CritiqueSeverity;
  /** 提案里的具体句子或位置；空证据的批评无法定位，按失败处理。 */
  evidence: string;
}

export type CritiqueParse =
  | { ok: true; issues: CritiqueIssue[]; verdict: string }
  | { ok: false; reason: string };

export type ComparisonWinner = "a" | "b" | "tie";

export type RankParse =
  | { ok: true; winner: ComparisonWinner; rationale: string; truncated: boolean }
  | { ok: false; reason: string };

/** rationale 超过这个长度就截断；账本存摘要，不存一份散文。 */
export const MAX_RATIONALE_CHARS = 500;
/** 单次批评的条目上限：模型偶尔会把同一句话拆成 40 条，账本不需要那么多行。 */
const MAX_ISSUES = 50;

const SEVERITIES: ReadonlySet<string> = new Set(["blocker", "major", "minor"]);
const WINNERS: ReadonlySet<string> = new Set(["a", "b", "tie"]);

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** 只剥掉「整个回答就是一个围栏」的情形，围栏外还有字的一律算散文。 */
function unwrapFence(raw: string): string {
  const trimmed = raw.trim();
  const fence = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  return fence ? fence[1].trim() : trimmed;
}

function parseJsonObject(raw: string): { ok: true; value: Record<string, unknown> } | { ok: false; reason: string } {
  const text = unwrapFence(raw ?? "");
  if (!text) return { ok: false, reason: "empty" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, reason: "not_json" };
  }
  const record = asRecord(parsed);
  if (!record) return { ok: false, reason: "not_object" };
  return { ok: true, value: record };
}

/**
 * 严格解析 `critic.review` 的输出：`{issues:[{claim,severity,evidence}], verdict}`。
 *
 * 严格的意思不是「尽量理解模型」：字段缺失、severity 不在三值内、evidence 为空、
 * 或者整段是散文，都返回 `ok:false`。注释里这句是契约的一部分——**绝不从散文里
 * 抠出「像批评的句子」当结果**。一条无法指向原句的批评，会污染修订与排名，而它
 * 看起来又和真批评一模一样，事后无从分辨。
 */
export function parseCritique(raw: string): CritiqueParse {
  const parsed = parseJsonObject(raw);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const record = parsed.value;

  if (!Array.isArray(record.issues)) return { ok: false, reason: "issues_missing" };
  const verdict = str(record.verdict);
  if (!verdict) return { ok: false, reason: "verdict_missing" };

  const issues: CritiqueIssue[] = [];
  for (const item of record.issues.slice(0, MAX_ISSUES)) {
    const entry = asRecord(item);
    if (!entry) return { ok: false, reason: "issue_not_object" };
    const claim = str(entry.claim);
    const severity = str(entry.severity);
    const evidence = str(entry.evidence);
    if (!claim) return { ok: false, reason: "issue_claim_missing" };
    if (!SEVERITIES.has(severity)) return { ok: false, reason: "issue_severity_invalid" };
    // 空证据的 issue 无法定位到提案中的句子，而「定位不到」正是我们要审计的东西。
    if (!evidence) return { ok: false, reason: "issue_evidence_missing" };
    issues.push({ claim, severity: severity as CritiqueSeverity, evidence });
  }
  return { ok: true, issues, verdict };
}

/**
 * 严格解析 `lead.rank` 的输出：`{winner:"a"|"b"|"tie", rationale}`。
 *
 * rationale 为空直接判失败：一次没有理由的比较，和没比过是一样的，只是多占了一行
 * 账本。超长只截断不留原文，`truncated` 让调用方能在界面提示「理由已截断」，而不是
 * 假装这就是模型说的全部。
 */
export function parseRank(raw: string): RankParse {
  const parsed = parseJsonObject(raw);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const record = parsed.value;

  const winner = str(record.winner).toLowerCase();
  if (!WINNERS.has(winner)) return { ok: false, reason: "winner_invalid" };
  const rationale = str(record.rationale);
  if (!rationale) return { ok: false, reason: "rationale_missing" };

  const chars = Array.from(rationale);
  if (chars.length <= MAX_RATIONALE_CHARS) {
    return { ok: true, winner: winner as ComparisonWinner, rationale, truncated: false };
  }
  return { ok: true, winner: winner as ComparisonWinner, rationale: chars.slice(0, MAX_RATIONALE_CHARS).join(""), truncated: true };
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

/** 提案标题：第一行前 80 字，够对方判断要不要读全文，也不至于把 prompt 撑爆。 */
function title(text: string): string {
  return clip(text.split(/\r?\n/).find((line) => line.trim().length > 0) ?? "", 80) || "（无标题）";
}

export interface PromptIdea {
  id: string;
  revision: number;
  text: string;
}

/**
 * `critic.review`（合同 §六 #3）。
 *
 * 输入是提案全文 + 其他提案标题 + 评审维度；输出只要 JSON。要求每条 issue 指向
 * 具体句子，是这条提示词唯一真正重要的约束：没有它，批评会退化成「创新性不足」
 * 这类无法修订、也无法核对的话。
 */
export function buildCritiquePrompt(idea: PromptIdea, others: PromptIdea[]): string {
  const lines = [
    "你是 swarm 中的评审，只做一件事：批评下面这份提案。",
    "",
    `提案编号：${idea.id}（第 ${idea.revision} 版）`,
    "提案全文：",
    clip(idea.text, 4000),
    "",
    "其他提案（仅作背景，不要批评它们，也不要拿它们替代本提案的证据）：",
  ];
  if (others.length === 0) {
    lines.push("（无）");
  } else {
    for (const other of others) lines.push(`- ${other.id}：${title(other.text)}`);
  }

  lines.push(
    "",
    "评审维度：可检验性、证据是否支持结论、与目标的贴合度、是否遗漏关键对照。",
    "只输出一个 JSON 对象，不要 markdown 代码围栏，不要在 JSON 之外写任何字：",
    '{"issues":[{"claim":"...","severity":"blocker|major|minor","evidence":"..."}],"verdict":"..."}',
    "规则：",
    "- 每条 issue 的 evidence 必须引用提案里的具体句子或明确位置（可写「第 2 段第 1 句」），不得只给判断。",
    "- severity 只能是 blocker / major / minor：blocker 表示结论不成立，major 表示需要补证据或对照，minor 表示表述问题。",
    "- 只批评，不复述提案内容；没有问题就给空 issues 数组，并在 verdict 里说明。",
    "- 不得引入提案之外的文献、数值或结论作为证据。",
  );
  return lines.join("\n");
}

/**
 * `lead.rank`（合同 §六 #4）。
 *
 * 两边全文都给，但不给任何「谁更像对的」提示；理由必须落在提案内部。引入外部证据
 * 会让比较变成「谁引用的文献多」，而这条链上根本没有检索步骤。
 */
export function buildRankPrompt(a: PromptIdea, b: PromptIdea): string {
  return [
    "你是 swarm 的裁决者，比较下面两份提案，判断哪一份更值得继续投入。",
    "",
    `提案 A（${a.id}，第 ${a.revision} 版）：`,
    clip(a.text, 3000),
    "",
    `提案 B（${b.id}，第 ${b.revision} 版）：`,
    clip(b.text, 3000),
    "",
    "只输出一个 JSON 对象，不要 markdown 代码围栏，不要在 JSON 之外写任何字：",
    '{"winner":"a|b|tie","rationale":"..."}',
    "规则：",
    "- winner 只能是 a、b 或 tie；两份同样成立时给 tie，不要为了给出胜者而编造差别。",
    "- rationale 不超过 300 字，必须说明依据的是两份提案里的哪些句子。",
    "- 不得引入提案里没有的证据、数值或文献；无法据此分出高下就给 tie 并说明。",
  ].join("\n");
}

export interface TallyEntry {
  ideaId: string;
  wins: number;
  losses: number;
  ties: number;
  /** 该 idea 参与的比较次数，等于 wins + losses + ties。 */
  comparisons: number;
}

export interface Tally {
  /**
   * 排名依据。字段名固定为 `wins`，不提供 `elo`/`rating` 别名——没有账本时
   * 界面拿不到任何看起来像评分的数字。
   */
  rankedBy: "wins";
  entries: TallyEntry[];
}

/**
 * 按比较账本计分并排序。
 *
 * 排序键：wins 降序 → ties 降序 → idea id 升序。最后一级是稳定性的来源：两个
 * idea 战绩完全相同的时候，名次不能随调用顺序变化，否则同一份账本刷新两次会给出
 * 两个榜。
 *
 * 只统计账本里出现过的 idea。没上过场的提案不进榜 —— 「零胜零负」不是一个名次，
 * 把它排进榜单等于暗示它打过。
 */
export function tally(comparisons: SwarmComparisonView[]): Tally {
  const entries = new Map<string, TallyEntry>();
  const ensure = (id: string): TallyEntry => {
    const existing = entries.get(id);
    if (existing) return existing;
    const created: TallyEntry = { ideaId: id, wins: 0, losses: 0, ties: 0, comparisons: 0 };
    entries.set(id, created);
    return created;
  };


  for (const comparison of comparisons) {
    const a = ensure(comparison.aId);
    const b = ensure(comparison.bId);
    a.comparisons += 1;
    b.comparisons += 1;
    if (comparison.winner === "a") {
      a.wins += 1;
      b.losses += 1;
    } else if (comparison.winner === "b") {
      b.wins += 1;
      a.losses += 1;
    } else {
      // tie 不加 wins。这一行是整个模块里最容易被「优化」掉的一行。
      a.ties += 1;
      b.ties += 1;
    }
  }

  return {
    rankedBy: "wins",
    entries: Array.from(entries.values()).sort((x, y) => {
      if (x.wins !== y.wins) return y.wins - x.wins;
      if (x.ties !== y.ties) return y.ties - x.ties;
      return x.ideaId < y.ideaId ? -1 : x.ideaId > y.ideaId ? 1 : 0;
    }),
  };
}

/**
 * 界面能不能把这一栏叫「Elo」。
 *
 * 它不产出分数，只回答一个准入问题：① 至少比较过一次；② 每一次比较都留了理由。
 * 空账本返回 false —— 那时界面只能显示「未比较」，不许显示任何形式的排名分。
 */
export function eloAvailable(comparisons: SwarmComparisonView[]): boolean {
  if (comparisons.length === 0) return false;
  return comparisons.every((comparison) => comparison.rationale.trim().length > 0);
}

export interface LedgerSummary {
  count: number;
  withRationale: number;
  ideasCovered: number;
}

/** UI 上「已比较 N 次」的唯一数据源，免得前端自己数出一个不一致的数。 */
export function ledgerSummary(comparisons: SwarmComparisonView[]): LedgerSummary {
  const ideas = new Set<string>();
  let withRationale = 0;
  for (const comparison of comparisons) {
    ideas.add(comparison.aId);
    ideas.add(comparison.bId);
    if (comparison.rationale.trim().length > 0) withRationale += 1;
  }
  return { count: comparisons.length, withRationale, ideasCovered: ideas.size };
}

/** 当前仍参与比较的提案：被修订取代（revised）或主动丢弃（dropped）的不再上场。 */
export function activeIdeas(ideas: SwarmIdeaView[]): SwarmIdeaView[] {
  return ideas.filter((idea) => idea.status !== "revised" && idea.status !== "dropped");
}
