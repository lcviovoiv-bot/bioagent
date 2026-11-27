/**
 * `lead.decompose` 作为**聊天 agent 的工具**。
 *
 * `decompose.ts` 已经有「一句目标 → 一份严格校验过的计划」这一步，HTTP 路由
 * （`POST /api/agent-runs/[id]/swarm/decompose`）也已经把它暴露出去；但那只对
 * 「调用方知道自己要一份计划」的人有用。聊天里的 lead 自己不会——它没有这个工具，
 * 所以用户说「把这个目标拆给几个 agent 并行做」时，它只能用散文描述，计划卡永远
 * 不会出现。这里补的就是这一格：模型调用本工具，服务端照旧走 `decomposeSwarm`。
 *
 * 四条硬约束（与路由同口径，不能因为入口变成工具就放松）：
 *
 * 1. **严格解析不修**。产出必须过 `parseDecomposeOutput`，失败就返回封闭错误码
 *    （`not_json` / `schema_invalid` / `unknown_reference` / `agents_over_cap` /
 *    `rounds_out_of_range`），而不是降级成「一句话计划」——被修过的计划代价在派发时才付。
 * 2. **不写库**。工具只返回计划 JSON，落库与批准仍由 `POST /swarm/plan` 负责，
 *    approval 闸不因为多了一个入口而被绕过。本模块连 `prisma` 都不 import。
 * 3. **身份只从上下文来**。入参只有 `goal` / `scope` / `hints`：没有 run id、没有
 *    conversation id，模型在结构上就无法指名别人的 run；计费与归属全部取自
 *    `dispatchAgentTool` 传进来的当前轮上下文。
 * 4. **预算沿用部署口径**。一次 decompose 的额度取 `caps.memberBudgetFen`，与路由
 *    完全一致，不新造环境变量。
 *
 * 工具输出永远是字符串（JSON），从不抛错：失败也是一条模型能读懂、能据此改写的观测。
 */
import { swarmCaps, type SwarmCaps } from "./config";
import {
  decomposeSwarm,
  type DecomposeErrorCode,
  type DecomposeLimits,
  type SwarmPlanner,
} from "./decompose";
import { swarmPlannerFromEnv, type PlannerOwner } from "./decompose-runner";

/**
 * provider 的 function name 只接受 `^[a-zA-Z0-9_-]{1,64}$`，点号会被 400 拒绝，
 * 所以线上名字是下划线版；注释和文档里仍称它为 `lead.decompose`。
 */
export const LEAD_DECOMPOSE_TOOL_NAME = "lead_decompose";

/** 与 `POST /swarm/decompose` 的 `MAX_GOAL_CHARS` 同值：两个入口不该有两套上限。 */
export const LEAD_DECOMPOSE_MAX_GOAL_CHARS = 4000;
/** 额外要求最多带几条；路由侧同样截到 20 条。 */
export const LEAD_DECOMPOSE_MAX_HINTS = 20;

type ToolSchema = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

/**
 * 工具 schema。参数里**没有**任何 id：run / conversation 由当前轮上下文决定，
 * 见 `runLeadDecomposeTool`。
 */
export function leadDecomposeToolSchema(): ToolSchema {
  return {
    type: "function",
    function: {
      name: LEAD_DECOMPOSE_TOOL_NAME,
      description:
        "把一个研究目标拆成可并行执行的 swarm 计划（每个节点带 kind/count/under/builds_on，会被严格校验）。只生成计划：不建 run、不冻结积分、不派发 agent，用户在计划卡上批准后才执行。用户给出需要多路并行验证的大目标时使用；目标本身还不清楚时先问清楚再调用。",
      parameters: {
        type: "object",
        properties: {
          goal: {
            type: "string",
            description: "要拆解的研究目标，用用户原话里的关键约束（对象、数据、判据）。",
          },
          scope: {
            type: "object",
            description: "可选。目标的范围限定（例如物种、队列、时间窗），会原样放进拆解提示词。",
            additionalProperties: true,
          },
          hints: {
            type: "array",
            items: { type: "string" },
            description: `可选。额外强调的要求，最多 ${LEAD_DECOMPOSE_MAX_HINTS} 条，例如「只看东亚队列」。`,
          },
        },
        required: ["goal"],
        additionalProperties: false,
      },
    },
  };
}

/** 当前轮的身份。全部来自服务端上下文，模型无法指定。 */
export type LeadDecomposeToolContext = {
  userId: string;
  conversationId: string;
  /** `gate.ts` 的开关判定结果；关闭时一次模型调用都不发。 */
  swarmEnabled: boolean;
};

export type LeadDecomposeToolDeps = {
  caps?: SwarmCaps;
  /** 测试注入：直接给一条模型路径，跳过 `swarmPlannerFromEnv`。 */
  planner?: SwarmPlanner | null;
  /** 测试注入：观察 planner 拿到的归属（用于断言模型指名的 id 不起作用）。 */
  makePlanner?: (owner: PlannerOwner) => SwarmPlanner | null;
};

type FailureCode =
  | DecomposeErrorCode
  | "swarm_disabled"
  | "goal_required"
  | "goal_too_long"
  | "context_unavailable"
  /** 没有执行器：一次模型调用都不发，重试也不会有结果。 */
  | "runner_unavailable"
  /** 模型调用本身失败（上游错误），与「计划写错」不是一回事。 */
  | "decompose_failed";

type ToolFailure = { ok: false; error: FailureCode; detail?: string };

function failure(error: FailureCode, detail?: string): string {
  const body: ToolFailure = detail === undefined ? { ok: false, error } : { ok: false, error, detail };
  return JSON.stringify(body);
}

function parseArgs(argsJson: string): { goal: string; scope: unknown; hints: string[] } {
  let raw: Record<string, unknown> = {};
  if (argsJson) {
    try {
      const parsed = JSON.parse(argsJson) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) raw = parsed as Record<string, unknown>;
    } catch {
      raw = {};
    }
  }
  return {
    goal: typeof raw.goal === "string" ? raw.goal.trim() : "",
    // `scope` 原样透传：`buildDecomposePrompt` 自己决定怎么序列化。
    scope: raw.scope,
    hints: Array.isArray(raw.hints)
      ? raw.hints.filter((h): h is string => typeof h === "string").slice(0, LEAD_DECOMPOSE_MAX_HINTS)
      : [],
  };
}

/**
 * 执行一次 `lead.decompose`。
 *
 * 顺序和路由一致：开关（不花钱）→ goal 形状（不花钱）→ 执行器/模型 → 严格解析。
 * 工具没有 status 码，`decomposeSwarm` 的 502/503/422 只作为 `status` 字段回给模型，
 * 让它可以区分「部署没配执行器（别再试）」和「计划写错了（可以改一版再交给用户）」。
 */
export async function runLeadDecomposeTool(
  argsJson: string,
  ctx: LeadDecomposeToolContext,
  deps: LeadDecomposeToolDeps = {},
): Promise<string> {
  if (!ctx.swarmEnabled) return failure("swarm_disabled", "用户没有打开 swarm；生成计划也要花模型调用，所以关闭时直接拒绝。");
  if (!ctx.userId || !ctx.conversationId) return failure("context_unavailable");

  const { goal, scope, hints } = parseArgs(argsJson);
  if (!goal) return failure("goal_required");
  if (goal.length > LEAD_DECOMPOSE_MAX_GOAL_CHARS) return failure("goal_too_long");

  const caps = deps.caps ?? swarmCaps();
  const limits: DecomposeLimits = { maxAgents: caps.maxAgents, maxRounds: caps.maxRounds };
  const owner: PlannerOwner = { userId: ctx.userId, parentRunId: null, conversationId: ctx.conversationId };
  const planner =
    deps.planner !== undefined
      ? deps.planner
      : (deps.makePlanner ?? ((o: PlannerOwner) => swarmPlannerFromEnv(o)))(owner);

  const result = await decomposeSwarm(
    { planner, budgetFen: caps.memberBudgetFen },
    { goal, scope, maxAgents: limits.maxAgents, maxRounds: limits.maxRounds, hints },
  );

  if (!result.ok) return failure(result.code as FailureCode, result.detail);
  return JSON.stringify({
    ok: true,
    tool: LEAD_DECOMPOSE_TOOL_NAME,
    plan: result.plan,
    declaredNodes: result.declaredNodes,
    effectiveAgents: result.effectiveAgents,
    repeatIf: result.repeatIf,
    repeatIfEvaluable: result.repeatIfEvaluable,
    limits,
    // 计划还没落库：批准仍走 `POST /swarm/plan`，工具不产生任何可执行的 run。
    persisted: false,
  });
}
