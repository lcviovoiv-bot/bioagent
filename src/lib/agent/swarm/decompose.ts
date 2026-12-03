/**
 * `lead.decompose`：从一句目标生成 swarm 计划。
 *
 * 上游 Biomni 的入口就是这个：用户给目标，主智能体把目标拆成一份 `swarm_plan`，
 * 用户在计划卡上批准，然后才有 agent 被派发。在 S8 之前，本仓的建计划路由要求
 * 调用方**自己**给一份完整计划 JSON——能力齐全，但没人会用。
 *
 * 三条口径，都是有意选的：
 *
 * 1. **严格解析，不修**。模型给的计划只要有一个字段不合 schema、有一个 `builds_on`
 *    指向不存在的 name、或者有效 agent 数超过批准上限，整份计划就作废。不做「补默认值」
 *    「丢掉非法字段再放行」——那不是容错，是把一份错误的计划伪装成合法的，代价在
 *    派发时才付（`under` 悬空会少建一半成员，`count` 写错会多花十倍预算）。
 * 2. **不重试**。解析失败就回错，由调用方决定要不要再来一次。自动重试会把
 *    「这个模型写不出这份 JSON」翻译成「多烧几次钱」，而且失败原因被第二次的
 *    成功掩盖掉。
 * 3. **不写库**。这里只产出计划；落库仍由 `POST /swarm/plan` 负责。职责分开之后，
 *    重跑 decompose 不会留下孤儿 `SwarmRun`，批准前的每一次尝试都是免费的（只花
 *    一次 decompose 的钱，不产生可执行的 run）。
 */
import { SWARM_HARD_MAX_ROUNDS } from "./config";
import { parseRepeatCondition } from "./select";
import { sizeSwarm, validatePlanForWrite, type SwarmPlan } from "./plan";

/** 解析失败的错误码。路由直接把它们当 422 的 `error` 返回，所以是一个封闭集合。 */
export type DecomposeErrorCode =
  | "not_json"
  | "schema_invalid"
  | "agents_over_cap"
  | "rounds_out_of_range"
  | "unknown_reference";

export interface DecomposeLimits {
  /** 部署愿为一个 run 付的 agent 数（`SwarmCaps.maxAgents`），不是 schema 的 1000。 */
  maxAgents: number;
  /** 轮数上限（`SwarmCaps.maxRounds`）。 */
  maxRounds: number;
}

export interface DecomposeInput extends DecomposeLimits {
  goal: string;
  scope?: unknown;
  /** 调用方想额外强调的点（例如「只看东亚队列」），原样进提示词。 */
  hints?: string[];
}

export interface DecomposedPlan {
  plan: SwarmPlan;
  declaredNodes: number;
  effectiveAgents: number;
  /** 计划里的 `repeat_if` 原文（可能为空串）。 */
  repeatIf: string;
  /**
   * `repeat_if` 能否被执行层机械求值。散文条件在这里就是 `false`——
   * 让批准卡在花钱之前说清「这份计划只会跑一轮」。
   */
  repeatIfEvaluable: boolean;
}

export type DecomposeParse =
  | ({ ok: true } & DecomposedPlan)
  | { ok: false; code: DecomposeErrorCode; detail: string };

/**
 * 提示词里给模型的 schema 示例。字段名必须与 `plan.ts` 的 zod 逐字一致——
 * 示例写错一个字段名，模型就会稳定地写出 schema_invalid。
 */
const SCHEMA_EXAMPLE = `{
  "tasks": [
    { "name": "拆解目标", "kind": "step", "note": "把目标拆成可独立验证的子问题", "count": 1 },
    { "name": "并行验证", "kind": "task", "under": "拆解目标", "role": "researcher",
      "note": "每个 count 写清为什么需要这么多个", "count": 3, "builds_on": ["拆解目标"],
      "output": "一份带出处的结论", "stage": "evidence" },
    { "name": "汇总", "kind": "decision", "builds_on": ["并行验证"], "note": "在候选里选一个继续",
      "count": 1, "next": [{ "name": "并行验证", "when": "指标未达标" }] }
  ],
  "repeat_if": "macro_rmse > 0.7"
}`;

/**
 * 组装 decompose 提示词。
 *
 * 四个上限（`maxAgents`、`maxRounds`、每个 `count` 的理由、`repeat_if` 的形状）
 * 全部写死进提示词而不是留给系统消息：模型不会读我们的代码，只有这段文字是约束。
 */
export function buildDecomposePrompt(input: DecomposeInput): string {
  const scope =
    input.scope === undefined || input.scope === null || (typeof input.scope === "object" && Object.keys(input.scope).length === 0)
      ? "（未指定，按目标本身能界定的范围）"
      : JSON.stringify(input.scope);
  const hints = (input.hints ?? []).map((h) => h.trim()).filter(Boolean);

  return [
    "你是生物医学研究任务的负责人。把下面的目标拆成一份可并行执行的 swarm 计划。",
    "",
    `目标：${input.goal.trim()}`,
    `范围：${scope}`,
    `agent 上限：${Math.max(1, Math.floor(input.maxAgents))}（按 count 沿 under 链相乘后的总数，不是节点个数）`,
    `轮数上限：${Math.max(1, Math.floor(input.maxRounds))}`,
    ...(hints.length > 0 ? ["额外要求：", ...hints.map((h) => `- ${h}`)] : []),
    "",
    "输出必须是一个 JSON 对象，字段形状如下：",
    SCHEMA_EXAMPLE,
    "",
    "规则（违反任何一条，这份计划都会被整体拒绝，不会被执行）：",
    `- 只输出 JSON 本身：不要 markdown 围栏，不要在 JSON 之外写任何字。`,
    "- 不要出现示例之外的字段名；数组没有内容就给 []，字符串没有内容就给 null。",
    "- kind 只能是 task / step / decision。只有 task 会派发 agent，step 与 decision 不派发。",
    "- 每个 task 的 note 必须写清「为什么需要 count 这么多个」；count 与实际理由不符会被人工驳回。",
    "- 有效 agent 数 = 每个 task 的 count 沿 under 链递归相乘后求和，必须 ≤ 上限。宁少勿多。",
    "- builds_on 与 under 只能指向本计划里已经出现过的 name（同名即同一个节点，名字必须唯一）。",
    "- 需要多轮收敛时才给 repeat_if，且必须是 `<指标> <比较符> <数值>` 这种可机械求值的形式",
    '  （比较符用 < <= > >= == !=，指标名只能是成员会报出的那个指标）；不需要多轮就给 null，',
    "  不要写「如果效果不好就再试」这类散文条件——它不会被执行，只会让这份计划停在第一轮。",
    "- 不要编造本目标里不存在的实体、数据集或测量值。",
  ].join("\n");
}

/** 去掉模型爱加的 ```json 围栏。只剥一层，剥完还带围栏就按 JSON 错误处理。 */
function stripFence(raw: string): string {
  const text = raw.trim();
  const fenced = /^```(?:json|JSON)?\s*\n([\s\S]*?)\n?```$/.exec(text);
  return fenced ? fenced[1].trim() : text;
}

/**
 * 解析并校验模型输出。任一条不满足即整份作废。
 *
 * `unknown_reference` 单独成一类，是因为它和 `schema_invalid` 的修法不同：
 * schema 错是「字段写错了」，引用错是「计划内部不自洽」——后者往往意味着模型
 * 把上一轮的名字记混了，重试一次通常能对，而前者重试也会错。
 */
export function parseDecomposeOutput(raw: string, limits: DecomposeLimits): DecomposeParse {
  // 上限自身先验：`maxRounds` 越界时根本没有「合法答案」，先判能省掉一次误判。
  const maxRounds = Math.floor(limits.maxRounds);
  if (!Number.isFinite(maxRounds) || maxRounds < 1 || maxRounds > SWARM_HARD_MAX_ROUNDS) {
    return {
      ok: false,
      code: "rounds_out_of_range",
      detail: `轮数上限必须在 1..${SWARM_HARD_MAX_ROUNDS} 之间，收到 ${limits.maxRounds}`,
    };
  }

  const text = stripFence(raw);
  if (!text) return { ok: false, code: "not_json", detail: "模型没有返回任何内容" };

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // 把前 80 字带回去：调用方要靠它判断是「模型在解释思路」还是「JSON 被截断」。
    return { ok: false, code: "not_json", detail: `返回的不是 JSON：${text.slice(0, 80)}` };
  }

  const validated = validatePlanForWrite(value);
  if (!validated.ok) {
    const dangling = validated.errors.find((e) =>
      e.code === "dangling_under" || e.code === "dangling_builds_on" || e.code === "dangling_next",
    );
    if (dangling) return { ok: false, code: "unknown_reference", detail: dangling.message };
    const first = validated.errors[0];
    return { ok: false, code: "schema_invalid", detail: first?.message ?? "计划不符合 schema" };
  }

  const plan = validated.plan;
  const size = sizeSwarm(plan);
  const cap = Math.max(1, Math.floor(limits.maxAgents));
  if (size.effectiveAgents > cap) {
    return {
      ok: false,
      code: "agents_over_cap",
      detail: `计划要 ${size.effectiveAgents} 个 agent，超过本次上限 ${cap}`,
    };
  }

  const repeatIf = plan.repeat_if ?? "";
  return {
    ok: true,
    plan,
    declaredNodes: size.declaredNodes,
    effectiveAgents: size.effectiveAgents,
    repeatIf,
    repeatIfEvaluable: parseRepeatCondition(repeatIf) !== null,
  };
}

/**
 * 一次模型调用的抽象。
 *
 * 比 `SwarmMemberRunner` 窄：这里没有成员、没有轮次、没有 trace，只有「给一段提示词，
 * 拿回一段文本」。路由侧用 `decompose-runner.ts` 把它接到既有 `SubagentRunner` 上，
 * 测试侧注入一个固定返回值的假实现。
 */
export type SwarmPlanner = (input: { prompt: string; budgetFen: number }) => Promise<
  { ok: true; text: string } | { ok: false; errorCode: string }
>;

export interface DecomposeDeps {
  planner: SwarmPlanner | null;
  /** 单次 decompose 的预算上限（fen）；沿用成员的默认额度，避免在这里另造一套定价。 */
  budgetFen: number;
}

export type DecomposeResult =
  | ({ ok: true } & DecomposedPlan)
  | { ok: false; status: 502 | 503 | 422; code: string; detail?: string };

/**
 * 完整一步：组装 → 调模型 → 严格解析。
 *
 * 没有执行器时 **503 且一次模型调用都不发**（fail-closed 与 pump 一致）；
 * 模型调用本身失败是 502，解析失败是 422——三种失败对应三种修法，
 * 混成一个 500 会让运维分不清该查配置、查上游、还是查提示词。
 */
export async function decomposeSwarm(deps: DecomposeDeps, input: DecomposeInput): Promise<DecomposeResult> {
  const prompt = buildDecomposePrompt(input);
  if (!deps.planner) return { ok: false, status: 503, code: "runner_unavailable" };

  const answer = await deps.planner({ prompt, budgetFen: deps.budgetFen });
  if (!answer.ok) return { ok: false, status: 502, code: "decompose_failed", detail: answer.errorCode };

  const parsed = parseDecomposeOutput(answer.text, { maxAgents: input.maxAgents, maxRounds: input.maxRounds });
  if (!parsed.ok) return { ok: false, status: 422, code: parsed.code, detail: parsed.detail };
  return parsed;
}
