/**
 * The member prompt (`member.execute`, contract §六 #2) and its output parser.
 *
 * Two things matter here and both are about *later* stages rather than this one:
 *
 * 1. The output is **structured** (`finding` / `entities` / `text` / `score`). `entities`
 *    with canonical keys is what makes cross-branch linking possible at all — the
 *    upstream rare-disease case joins eleven genes across organ systems, which a
 *    free-text summary cannot do. A member that answers in prose is a member whose
 *    work cannot be reused by round 2. `score` is the one number a round can be
 *    ranked by; it is optional because most nodes are not experiments.
 * 2. The prompt tells the member, in so many words, **not to pass upstream results
 *    off as its own finding**. Without that line a swarm produces N paraphrases of
 *    the same seed and the count of agents becomes decoration.
 *
 * Parsing is tolerant on purpose: a model that ignores the JSON instruction still
 * produced a usable answer, so the raw text is kept and flagged `parsed: false`
 * instead of being thrown away. That mirrors how the fence fallback behaves in the
 * UI (unparseable plan → render the code block, do not render nothing).
 */
import type { SwarmPlanTask } from "./plan";
import { readHigherIsBetter, readScoreValue, type MemberScore } from "./select";

/** One upstream result a member is allowed to build on. */
export interface UpstreamResult {
  /** Plan node the text came from. */
  node: string;
  /** Optional label from `builds_on[].label` ("best model so far", …). */
  label?: string | null;
  text: string;
}

export interface MemberPromptInput {
  goal: string;
  round: number;
  role: string;
  task: SwarmPlanTask;
  /** Fan-out instance marker (`COL1A1`, `disease 3`); empty for a single instance. */
  suffix: string;
  upstream: UpstreamResult[];
}

const ROLE_TEXT: Record<string, string> = {
  researcher: "研究核查",
  reviewer: "评审",
  planner: "规划",
  proposer: "提案",
  critic: "批评",
  judge: "比较裁决",
  synthesizer: "汇总",
};

/** How much of one upstream answer a member sees. Enough for a claim, not a transcript. */
export const MAX_UPSTREAM_CHARS = 600;

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max)}…` : flat;
}

export function buildMemberPrompt(input: MemberPromptInput): string {
  const { goal, round, role, task, suffix } = input;
  const label = ROLE_TEXT[role] ?? role;
  const lines: string[] = [
    `你是 swarm 中的一名${label}，只负责下面这一个节点。`,
    "",
    `总目标：${clip(goal, 1200)}`,
    `轮次：第 ${round} 轮`,
    `节点：${task.name}${suffix ? `（实例 ${suffix}）` : ""}`,
  ];
  if (task.note) lines.push(`节点说明：${clip(task.note, 400)}`);
  if (task.output) lines.push(`期望产出：${clip(task.output, 300)}`);
  if (task.stage) lines.push(`阶段要求：${clip(task.stage, 200)}`);

  lines.push("", "上游结果（只能作为依据，不得复述成你自己的结论）：");
  if (input.upstream.length === 0) {
    lines.push("（无）");
  } else {
    for (const item of input.upstream) {
      const tag = item.label ? `${item.node} · ${item.label}` : item.node;
      lines.push(`- [${tag}] ${clip(item.text, MAX_UPSTREAM_CHARS)}`);
    }
  }

  lines.push(
    "",
    "只输出一个 JSON 对象，不要 markdown 代码围栏，不要在 JSON 之外写任何字：",
    '{"finding":[{"claim":"...","evidence":"..."}],"entities":[{"key":"...","type":"gene|disease|compound|pathway|other","claim":"..."}],"text":"...","score":null}',
    "规则：",
    "- finding 只写本轮能支撑的判断；没有就给空数组，并在 text 里明确写「未找到」。",
    "- entities.key 用规范符号：基因用 HGNC symbol，化合物用 ChEMBL id 或 InChIKey，疾病用 MONDO/OMIM 名。",
    "- text 是一段可被负责人直接引用的结论，不超过 200 字。",
    '- score 只在本节点要求一个可量化结果时给（误差、命中率、AUC 等）：{"name":"指标名","value":数字,"higher_is_better":true|false}。',
    "- 指标名用节点说明里写的那个；数值写成一个数字（百分比换成 0..1 的小数），不要写区间、均值±方差或带单位的字符串。",
    "- 没有可量化结果就给 null。score 决定下一轮从谁的结果继续，写错比不给更糟。",
    "- 不得把上游结果原样当成你的发现；不得编造未在输入中出现的数值。",
  );
  return lines.join("\n");
}

export interface MemberFinding {
  claim: string;
  evidence: string;
}

export interface MemberEntity {
  key: string;
  type: string;
  claim: string;
}

export interface ParsedMemberOutput {
  /** True when the answer followed the JSON contract. */
  parsed: boolean;
  findings: MemberFinding[];
  entities: MemberEntity[];
  /** The member's own number, when the node asked for one. Drives round selection. */
  score: MemberScore | null;
  /** What gets stored as `resultText`: the contract's `text`, or the raw answer. */
  text: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Strip a fenced block if the model wrapped its JSON in one anyway. */
function unwrapFence(raw: string): string {
  const fence = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(raw.trim());
  return fence ? fence[1].trim() : raw.trim();
}

export function parseMemberOutput(raw: string): ParsedMemberOutput {
  const text = raw.trim();
  if (!text) return { parsed: false, findings: [], entities: [], score: null, text: "" };

  let value: unknown;
  try {
    value = JSON.parse(unwrapFence(text));
  } catch {
    return { parsed: false, findings: [], entities: [], score: null, text };
  }
  const record = asRecord(value);
  if (!record) return { parsed: false, findings: [], entities: [], score: null, text };

  const findings: MemberFinding[] = [];
  if (Array.isArray(record.finding)) {
    for (const item of record.finding) {
      const entry = asRecord(item);
      const claim = str(entry?.claim);
      if (!claim) continue;
      findings.push({ claim, evidence: str(entry?.evidence) });
    }
  }

  const entities: MemberEntity[] = [];
  const seen = new Set<string>();
  if (Array.isArray(record.entities)) {
    for (const item of record.entities) {
      const entry = asRecord(item);
      const key = str(entry?.key);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      entities.push({ key, type: str(entry?.type) || "other", claim: str(entry?.claim) });
    }
  }

  const score = readScore(record.score);
  const answer = str(record.text);
  // A JSON object with nothing usable in it is not a valid answer; keep the raw
  // text so the report can show what the model actually said. A bare score still
  // counts as usable — it is an experiment result, which is what round 2 consumes.
  if (!answer && findings.length === 0 && entities.length === 0 && !score) {
    return { parsed: false, findings: [], entities: [], score: null, text };
  }
  const fallback = score ? `指标 ${score.name}=${score.value}` : findings.map((f) => f.claim).join("；");
  return { parsed: true, findings, entities, score, text: answer || fallback };
}

/**
 * `{"name","value","higher_is_better"}` — anything else is no score at all.
 *
 * The value and direction go through the same readers as round selection
 * (`readScoreValue` / `readHigherIsBetter`): a member that answered `"value": null`
 * must not enter the ledger as `0` here and then be re-read as a real number there.
 */
function readScore(input: unknown): MemberScore | null {
  const record = asRecord(input);
  if (!record) return null;
  const name = str(record.name);
  const value = readScoreValue(record.value);
  if (!name || value === null) return null;
  return { name, value, higherIsBetter: readHigherIsBetter(record.higher_is_better) };
}
