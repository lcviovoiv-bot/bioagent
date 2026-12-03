/**
 * 一次锦标赛 pass 的编排：提案 → 批评 → 修订 → 配对 → 裁决 → 落库 → 统计。
 *
 * 顺序是契约的一部分，尤其最后两步：**先落库、再统计**。如果先把比较攒在内存里
 * 算完再写，进程在两者之间崩掉就会出现「界面显示了 12 场比较、账本只有 9 行」，
 * 而 Elo 准入看的正是账本行数。所以 tally 一律读回写进去的行。
 *
 * 退化路径写死在这里，不留解释空间：
 *
 * - 批评全部失败 → 提案保持 open，照常配对。批评缺失不构成伪造比较的理由，
 *   但 `skippedCritiques` 会逐条列出失败原因，不会被静默吞掉。
 * - 裁决全部失败 → `comparisons = []`、`tally.entries = []`、`eloAvailable = false`。
 *   没有任何成员散文会被拿来「推断」一个胜者。
 * - 调用次数到上限 → 未跑的批评/对局进 skipped，原因写 `call_budget`。
 *
 * 修订为什么不由模型改写：合同只给了 `critic.review` 与 `lead.rank` 两套提示词。
 * 让批评者「顺手改一版」会把它的观点混进提案，之后再也分不清哪句话是原作者的。
 * 所以新版本只承载「原文 + 待解决的批评条目」，每条都标明未解决。
 */
import { swarmMemberBudgetFen } from "./config";
import type { SwarmMemberRecord, SwarmMemberRunner } from "./pump";
import {
  activeIdeas,
  buildCritiquePrompt,
  buildRankPrompt,
  eloAvailable,
  parseCritique,
  parseRank,
  planPairings,
  tally,
  type CritiqueIssue,
  type Tally,
} from "./tournament";
import type { SwarmComparisonView, SwarmIdeaView, TournamentStore } from "./tournament-store";

/** 一次 pass 的默认模型调用上限。批评 N 次 + 对局 n(n-1)/2 次，40 够 7 条提案。 */
export const DEFAULT_TOURNAMENT_CALLS = 40;
export const MAX_TOURNAMENT_CALLS = 600;
/** 单条提案文本上限，防止一次请求把 prompt 撑爆。 */
const MAX_PROPOSAL_CHARS = 4000;
const MAX_PROPOSALS = 40;

export interface SkippedPair {
  a: string;
  b: string;
  reason: string;
}

export interface SkippedCritique {
  ideaId: string;
  reason: string;
}

export interface TournamentDeps {
  store: TournamentStore;
  /** null 表示部署没有开执行器；此时整条 pass 拒绝运行。 */
  runner: SwarmMemberRunner | null;
  now?: () => Date;
  /** 单次模型调用的预算（分）。默认与成员一致。 */
  budgetFenPerCall?: number;
  maxCalls?: number;
}

export interface TournamentInput {
  swarmId: string;
  userId: string;
  /** 本轮新提案；省略表示只对库里已有的提案做批评与比较（重跑/补跑）。 */
  proposals?: { text: string; proposerMemberId?: string | null }[];
  round?: number;
}

export type TournamentResult =
  | {
      ok: true;
      ideas: SwarmIdeaView[];
      revised: SwarmIdeaView[];
      comparisons: SwarmComparisonView[];
      skippedPairs: SkippedPair[];
      skippedCritiques: SkippedCritique[];
      tally: Tally;
      eloAvailable: boolean;
      notExperimentallyValidated: true;
      calls: number;
      round: number;
    }
  | { ok: false; status: number; code: string; detail?: string };

const SEVERITY_ORDER: Record<CritiqueIssue["severity"], number> = { blocker: 0, major: 1, minor: 2 };

/**
 * 修订行正文。刻意不重写提案：只把仍然成立、且严重度到 major 以上的批评按序追加，
 * 并明确标注「未解决」。这样下一轮谁读这份修订，都不会把批评者的要求当成作者的结论。
 */
function revisionText(original: string, issues: CritiqueIssue[], revision: number): string {
  const actionable = issues
    .filter((issue) => issue.severity === "blocker" || issue.severity === "major")
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const lines = [original, "", `【第 ${revision} 版修订要求（以下为未解决的批评，不是已完成的修改）】`];
  for (const issue of actionable) {
    lines.push(`- [${issue.severity}] ${issue.claim}（依据：${issue.evidence}）`);
  }
  return lines.join("\n");
}

function normalizeProposals(input: TournamentInput["proposals"]): { text: string; proposerMemberId: string | null }[] {
  if (!Array.isArray(input)) return [];
  const out: { text: string; proposerMemberId: string | null }[] = [];
  for (const item of input.slice(0, MAX_PROPOSALS)) {
    const text = typeof item?.text === "string" ? item.text.trim() : "";
    if (!text) continue;
    out.push({ text: text.slice(0, MAX_PROPOSAL_CHARS), proposerMemberId: item.proposerMemberId ?? null });
  }
  return out;
}

/** 一次模型调用。成员记录是合成的：执行器只读 user/parentRun/conversation 和 prompt。 */
function syntheticMember(label: string, role: string, round: number): SwarmMemberRecord {
  return {
    id: label,
    // 锦标赛的批评/裁决不是计划节点，也就没有子会话可挂：空串表示「这不是一个成员会话」。
    // 计费走 `run.conversationId`（根会话），与成员会话无关。
    conversationId: "",
    nodeName: label,
    ordinal: 0,
    suffix: "",
    role,
    round,
    status: "queued",
    resultText: "",
    errorCode: "",
    consumedFen: 0,
    traceJson: "[]",
  };
}

export async function runTournamentPass(deps: TournamentDeps, input: TournamentInput): Promise<TournamentResult> {
  const clock = deps.now ?? (() => new Date());
  const store = deps.store;

  const swarm = await store.swarmOf(input.swarmId);
  if (!swarm || swarm.userId !== input.userId) return { ok: false, status: 404, code: "not_found" };
  // 没有执行器就不开始：批评和裁决都是真实的花费，宁可 503 也不能产出「看起来比过」
  // 的空账本。
  if (!deps.runner) return { ok: false, status: 503, code: "runner_unavailable" };

  const requested = deps.maxCalls === undefined ? DEFAULT_TOURNAMENT_CALLS : Math.floor(Number(deps.maxCalls));
  const maxCalls = Number.isFinite(requested) ? Math.min(MAX_TOURNAMENT_CALLS, Math.max(1, requested)) : DEFAULT_TOURNAMENT_CALLS;
  const budgetFen = deps.budgetFenPerCall && deps.budgetFenPerCall > 0 ? deps.budgetFenPerCall : swarmMemberBudgetFen();
  const round = input.round ?? (swarm.round > 0 ? swarm.round : 1);

  const runner = deps.runner;
  let calls = 0;
  const revised: SwarmIdeaView[] = [];
  const skippedPairs: SkippedPair[] = [];
  const skippedCritiques: SkippedCritique[] = [];

  const invoke = async (role: string, label: string, prompt: string) => {
    calls += 1;
    try {
      const result = await runner({
        run: { userId: swarm.userId, parentRunId: swarm.parentRunId, conversationId: swarm.conversationId },
        member: syntheticMember(label, role, round),
        prompt,
        budgetFen,
        emit: async () => {},
      });
      if (result.ok) return { ok: true as const, text: result.text };
      return { ok: false as const, code: result.errorCode || "runner_error" };
    } catch {
      return { ok: false as const, code: "runner_threw" };
    }
  };

  const proposals = normalizeProposals(input.proposals);
  if (proposals.length > 0) {
    await store.createIdeas({ swarmId: input.swarmId, round, ideas: proposals, now: clock() });
  }

  // 第一段：批评。只批评仍在上场的版本（被取代的版本留给历史，不再花钱）。
  let ideas = await store.listIdeas(input.swarmId);
  for (const idea of activeIdeas(ideas)) {
    if (calls >= maxCalls) {
      skippedCritiques.push({ ideaId: idea.id, reason: "call_budget" });
      continue;
    }
    const others = ideas
      .filter((other) => other.id !== idea.id && other.status !== "revised" && other.status !== "dropped")
      .map((other) => ({ id: other.id, revision: other.revision, text: other.text }));
    const response = await invoke(
      "critic",
      `critic:${idea.id}`,
      buildCritiquePrompt({ id: idea.id, revision: idea.revision, text: idea.text }, others),
    );
    if (!response.ok) {
      skippedCritiques.push({ ideaId: idea.id, reason: response.code });
      continue;
    }
    const critique = parseCritique(response.text);
    if (!critique.ok) {
      // 散文不是批评。记 skipped 而不是把「像批评的句子」存进账本。
      skippedCritiques.push({ ideaId: idea.id, reason: `critique_${critique.reason}` });
      continue;
    }
    const blocking = critique.issues.some((issue) => issue.severity === "blocker" || issue.severity === "major");
    if (!blocking) {
      await store.markIdeaStatus(input.swarmId, idea.id, "critiqued");
      continue;
    }
    const next = await store.reviseIdea({
      swarmId: input.swarmId,
      ideaId: idea.id,
      text: revisionText(idea.text, critique.issues, idea.revision + 1),
      now: clock(),
    });
    if (next) revised.push(next);
    else skippedCritiques.push({ ideaId: idea.id, reason: "revise_failed" });
  }

  // 第二段：配对与裁决。重新读一遍：修订会产生新 id，配对必须打在最新版本上。
  ideas = await store.listIdeas(input.swarmId);
  const contenders = activeIdeas(ideas);
  const byId = new Map(contenders.map((idea) => [idea.id, idea]));

  for (const pair of planPairings(contenders.map((idea) => idea.id))) {
    const a = byId.get(pair.a);
    const b = byId.get(pair.b);
    if (!a || !b) {
      skippedPairs.push({ ...pair, reason: "idea_missing" });
      continue;
    }
    if (calls >= maxCalls) {
      skippedPairs.push({ ...pair, reason: "call_budget" });
      continue;
    }
    const response = await invoke(
      "judge",
      `judge:${a.id}:${b.id}`,
      buildRankPrompt({ id: a.id, revision: a.revision, text: a.text }, { id: b.id, revision: b.revision, text: b.text }),
    );
    if (!response.ok) {
      skippedPairs.push({ ...pair, reason: `judge_${response.code}` });
      continue;
    }
    const rank = parseRank(response.text);
    if (!rank.ok) {
      skippedPairs.push({ ...pair, reason: `rank_${rank.reason}` });
      continue;
    }
    // planPairings 已经保证 a < b，所以模型给的 a/b 就是库里的方向；store 里再归一
    // 一次只防调用方绕过配对直接写账本。
    await store.addComparison({
      swarmId: input.swarmId,
      aId: a.id,
      bId: b.id,
      winner: rank.winner,
      rationale: rank.rationale,
      now: clock(),
    });
    await store.markIdeaStatus(input.swarmId, a.id, "ranked");
    await store.markIdeaStatus(input.swarmId, b.id, "ranked");
  }

  // 第三段：读回账本再统计。
  const comparisons = await store.listComparisons(input.swarmId);
  const finalIdeas = await store.listIdeas(input.swarmId);

  return {
    ok: true,
    ideas: finalIdeas,
    revised,
    comparisons,
    skippedPairs,
    skippedCritiques,
    tally: tally(comparisons),
    eloAvailable: eloAvailable(comparisons),
    notExperimentallyValidated: true,
    calls,
    round,
  };
}
