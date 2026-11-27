/**
 * S8 — `lead.decompose` 作为聊天 agent 工具（`src/lib/agent/swarm/lead-decompose-tool.ts`）。
 *
 * 这里钉的不是「能生成一份计划」，而是这个新入口**没有放松**任何旧约束：
 *
 *   1. 产出照样过 `parseDecomposeOutput`，四个可从本路径触发的错误码互不混淆；
 *   2. 失败就是失败，返回里没有 plan，也不会重试第二次（不把解析失败翻译成多烧一次钱）；
 *   3. 工具不碰数据库——源文件里没有 prisma，失败路径不可能留下半份计划；
 *   4. 身份只从当前轮上下文取，模型在参数里塞别人的 run / conversation 不起作用；
 *   5. 开关关闭时不花一次模型调用。
 *
 * `rounds_out_of_range` 在本路径上不可达：上限来自 `swarmCaps()`，而它已经把
 * `maxRounds` 夹在 1..SWARM_HARD_MAX_ROUNDS 里（最后一条断言就是在钉这一点），
 * 所以那条错误码由路由层负责（用户可以在请求体里指定上限，工具不能）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SWARM_HARD_MAX_ROUNDS, swarmCaps, type SwarmCaps } from "../src/lib/agent/swarm/config";
import type { SwarmPlanner } from "../src/lib/agent/swarm/decompose";
import type { PlannerOwner } from "../src/lib/agent/swarm/decompose-runner";
import {
  LEAD_DECOMPOSE_MAX_GOAL_CHARS,
  LEAD_DECOMPOSE_TOOL_NAME,
  leadDecomposeToolSchema,
  runLeadDecomposeTool,
} from "../src/lib/agent/swarm/lead-decompose-tool";

const ctx = { userId: "user-mine", conversationId: "conv-mine", swarmEnabled: true };

function caps(overrides: Partial<SwarmCaps> = {}): SwarmCaps {
  return { maxAgents: 6, concurrency: 2, maxRounds: 3, memberBudgetFen: 50, ...overrides };
}

/** 有效 agent = 2 + 2×2 = 6，与 `swarm-decompose.test.ts` 用的是同一份计划。 */
const validPlan = {
  tasks: [
    { name: "split", kind: "step", count: 1, note: "把目标拆成两个可独立验证的子问题" },
    { name: "probe", kind: "task", under: "split", count: 2, note: "两条互斥的技术路线，各跑一次", builds_on: [] },
    { name: "refine", kind: "task", under: "probe", count: 2, note: "每条路线各要两个样本才能比", output: "一份带出处的结论", stage: "evidence" },
  ],
  repeat_if: "macro_rmse > 0.7",
};

type ToolOk = {
  ok: true;
  tool: string;
  plan: { tasks: Array<{ name: string; kind?: string; builds_on?: unknown[] }>; repeat_if?: string | null };
  declaredNodes: number;
  effectiveAgents: number;
  repeatIf: string;
  repeatIfEvaluable: boolean;
  limits: { maxAgents: number; maxRounds: number };
  persisted: boolean;
};
type ToolErr = { ok: false; error: string; detail?: string };

function plannerReturning(text: string, seen: string[] = []): SwarmPlanner {
  return async ({ prompt, budgetFen }) => {
    seen.push(`${prompt.length}:${budgetFen}`);
    return { ok: true, text };
  };
}

function run(args: unknown, deps: Parameters<typeof runLeadDecomposeTool>[2] = {}, context = ctx) {
  return runLeadDecomposeTool(JSON.stringify(args), context, { caps: caps(), ...deps });
}

/* -------------------------------- 正常产出 -------------------------------- */

test("合法计划被接受，形状与建计划接口一致，且明确标记未落库", async () => {
  const seen: string[] = [];
  const out = JSON.parse(
    await run({ goal: "找出 AD 中最可成药的新靶点", scope: { disease: "Alzheimer" }, hints: ["只看东亚队列"] }, {
      planner: plannerReturning(JSON.stringify(validPlan), seen),
    }),
  ) as ToolOk;

  assert.equal(out.ok, true);
  assert.equal(out.tool, LEAD_DECOMPOSE_TOOL_NAME);
  assert.equal(out.effectiveAgents, 6);
  assert.equal(out.declaredNodes, 3);
  assert.equal(out.repeatIfEvaluable, true, "`<指标> <比较符> <数值>` 必须被判为可求值");
  assert.deepEqual(out.limits, { maxAgents: 6, maxRounds: 3 });
  assert.equal(out.persisted, false, "工具只产出计划，落库仍由 POST /swarm/plan 负责");
  // 计划本身没有被改写：字段名与嵌套的 builds_on / under 都原样保留。
  assert.equal(out.plan.tasks.length, 3);
  assert.equal(out.plan.tasks[2].name, "refine");
  // 预算沿用 caps.memberBudgetFen（50），不是另造一个数。
  assert.equal(seen.length, 1);
  assert.ok(seen[0].endsWith(":50"), "memberBudgetFen 要真的传到模型调用上");
});

/* ------------------------------- 错误码区分 ------------------------------- */

test("四个可从本路径触发的错误码互不混淆，且失败结果里没有 plan", async () => {
  const cases: Array<{ args: unknown; text: string; code: string; deps?: Parameters<typeof runLeadDecomposeTool>[2] }> = [
    // 散文不是计划。
    { args: { goal: "拆一下" }, text: "我建议先拆成三步，然后并行验证。", code: "not_json" },
    // 字段写错：不猜成 task。
    { args: { goal: "拆一下" }, text: JSON.stringify({ tasks: [{ name: "a", kind: "agent", count: 1 }] }), code: "schema_invalid" },
    // 计划内部不自洽：名字记混了，和字段写错分开报。
    {
      args: { goal: "拆一下" },
      text: JSON.stringify({ tasks: [{ name: "a", kind: "task", count: 1, builds_on: ["ghost"] }] }),
      code: "unknown_reference",
    },
    // 有效 agent 超上限（6 > 5）。
    { args: { goal: "拆一下" }, text: JSON.stringify(validPlan), code: "agents_over_cap", deps: { caps: caps({ maxAgents: 5 }) } },
  ];

  const seenCodes = new Set<string>();
  for (const item of cases) {
    const out = JSON.parse(
      await run(item.args, { planner: plannerReturning(item.text), ...item.deps }),
    ) as ToolErr & { plan?: unknown };
    assert.equal(out.ok, false, item.code);
    assert.equal(out.error, item.code);
    assert.equal("plan" in out, false, `${item.code} 不许夹带一份被修过的计划`);
    seenCodes.add(out.error);
  }
  assert.equal(seenCodes.size, 4, "四个错误码必须是四个不同的值");
});

test("解析失败不重试：一次 decompose 只花一次模型调用", async () => {
  const seen: string[] = [];
  const out = JSON.parse(
    await run({ goal: "拆一下" }, { planner: plannerReturning("不是 JSON", seen) }),
  ) as ToolErr;
  assert.equal(out.error, "not_json");
  assert.equal(seen.length, 1, "自动重试会把「写不出 JSON」翻译成「多烧几次钱」");
});

test("没有执行器时 runner_unavailable，且一次模型调用都不发", async () => {
  let built = 0;
  const out = JSON.parse(
    await run({ goal: "拆一下" }, {
      planner: null,
      makePlanner: () => {
        built += 1;
        return null;
      },
    }),
  ) as ToolErr;
  assert.equal(out.error, "runner_unavailable");
  assert.equal(built, 0, "planner 为 null 时不该再去构造执行器");
});

/* ----------------------------- 解析失败无写操作 ---------------------------- */

test("工具本体不碰数据库：源文件里没有 prisma，也没有任何写方法", () => {
  const src = readFileSync(join(process.cwd(), "src/lib/agent/swarm/lead-decompose-tool.ts"), "utf8");
  assert.equal(/@\/lib\/db/.test(src), false, "工具不能自己落库：批准闸只能在 POST /swarm/plan 上");
  assert.equal(/prisma\./.test(src), false, "工具不能自己落库：批准闸只能在 POST /swarm/plan 上");
  for (const write of [".create(", ".update(", ".upsert(", ".delete(", "swarmRun", "swarmMember"]) {
    assert.equal(src.includes(write), false, `工具源码里出现了写库痕迹 ${write}`);
  }
  // 失败路径的证据：解析失败时返回体只有 error/detail，没有 plan。
  assert.equal(/plan:\s*result\.plan/.test(src), true, "成功路径才带 plan");
});

test("失败的返回里没有第二个可执行入口", async () => {
  const out = JSON.parse(
    await run({ goal: "拆一下" }, { planner: plannerReturning("这里应该是 JSON") }),
  ) as Record<string, unknown>;
  assert.equal(out.ok, false);
  assert.equal("persisted" in out, false);
  assert.equal("plan" in out, false);
});

/* --------------------------------- 权限 ---------------------------------- */

test("入参 schema 里没有任何 run / conversation 字段", () => {
  const schema = leadDecomposeToolSchema();
  // provider 的 function name 正则；点号版 `lead.decompose` 只存在于注释里。
  assert.match(LEAD_DECOMPOSE_TOOL_NAME, /^[a-zA-Z0-9_-]{1,64}$/);
  const props = Object.keys((schema.function.parameters as { properties: Record<string, unknown> }).properties);
  assert.deepEqual(props.sort(), ["goal", "hints", "scope"]);
  assert.equal((schema.function.parameters as { additionalProperties: boolean }).additionalProperties, false);
  for (const forbidden of ["runId", "run_id", "agentRunId", "conversationId", "conversation_id", "userId"]) {
    assert.equal(props.includes(forbidden), false, `参数里不许出现 ${forbidden}`);
  }
});

test("模型在参数里指定他人的 run / conversation 不生效，身份只取当前轮上下文", async () => {
  const owners: PlannerOwner[] = [];
  const out = JSON.parse(
    await run(
      {
        goal: "找出可成药靶点",
        // 这些都是模型「想指定」的东西；服务端必须忽略。
        runId: "someone-elses-run",
        conversationId: "someone-elses-conversation",
        userId: "someone-elses-user",
      },
      {
        planner: undefined,
        makePlanner: (owner) => {
          owners.push(owner);
          return plannerReturning(JSON.stringify(validPlan));
        },
      },
    ),
  ) as ToolOk;

  assert.equal(out.ok, true);
  assert.equal(owners.length, 1);
  assert.deepEqual(owners[0], { userId: "user-mine", parentRunId: null, conversationId: "conv-mine" });
  assert.notEqual(owners[0].conversationId, "someone-elses-conversation");
  assert.equal(owners[0].parentRunId, null, "聊天轮没有父 run：不编一个 run id 去计费");
});

/* ------------------------------- 开关与入参 ------------------------------- */

test("开关关闭时 swarm_disabled，一次模型调用都不发", async () => {
  let built = 0;
  const out = JSON.parse(
    await run({ goal: "拆一下" }, {
      makePlanner: () => {
        built += 1;
        return plannerReturning(JSON.stringify(validPlan));
      },
    }, { ...ctx, swarmEnabled: false }),
  ) as ToolErr;
  assert.equal(out.error, "swarm_disabled");
  assert.equal(built, 0, "关掉开关的人不该为一次生成计划付钱");
});

test("goal 缺失或过长时不进模型；scope/hints 的非法形状被丢弃而不是抛错", async () => {
  let calls = 0;
  const makePlanner = () => {
    calls += 1;
    return plannerReturning(JSON.stringify(validPlan));
  };

  assert.equal((JSON.parse(await run({ goal: "   " }, { makePlanner })) as ToolErr).error, "goal_required");
  assert.equal(
    (JSON.parse(await run({ goal: "x".repeat(LEAD_DECOMPOSE_MAX_GOAL_CHARS + 1) }, { makePlanner })) as ToolErr).error,
    "goal_too_long",
  );
  assert.equal(calls, 0, "形状检查必须先于任何一次模型调用");

  // hints 里混了非字符串、scope 给了数组：不抛错，按缺失处理。
  const out = JSON.parse(
    await run({ goal: "拆一下", hints: ["只看东亚队列", 42, null], scope: [1, 2] }, {
      planner: plannerReturning(JSON.stringify(validPlan)),
    }),
  ) as ToolOk;
  assert.equal(out.ok, true);
});

test("坏 JSON 参数不抛错，按 goal_required 拒绝", async () => {
  const out = JSON.parse(
    await runLeadDecomposeTool("{not json", ctx, { caps: caps(), planner: plannerReturning(JSON.stringify(validPlan)) }),
  ) as ToolErr;
  assert.equal(out.error, "goal_required");
});

/* --------------------------------- 接线 ---------------------------------- */

test("接线没有掉：对话层注入 schema，engine 分发到本模块并从上下文取身份", () => {
  const dialogue = readFileSync(join(process.cwd(), "src/lib/agent/scientific-dialogue.ts"), "utf8");
  assert.match(dialogue, /leadDecomposeToolSchema\(\)/, "工具必须真的进入模型可见的工具表");
  assert.match(dialogue, /LEAD_DECOMPOSE_TOOL_NAME/, "同一轮内的调用次数上限按名字判定");

  const engine = readFileSync(join(process.cwd(), "src/lib/agent/engine.ts"), "utf8");
  assert.match(engine, /runLeadDecomposeTool\(argsJson/, "dispatchAgentTool 必须路由到本模块");
  assert.match(
    engine,
    /swarmEnabled: input\.billingRequest \? swarmEnabledForRequest\(input\.billingRequest\) : false/,
    "开关必须来自本轮请求，不能由模型参数决定",
  );
});

/* ------------------------------ 上限口径一致 ------------------------------ */
test("上限来自 swarmCaps()，maxRounds 永远落在硬上限内（rounds_out_of_range 在本路径不可达）", () => {
  const live = swarmCaps({ BIOMNI_SWARM_MAX_ROUNDS: "999", BIOMNI_SWARM_MAX_AGENTS: "99999" });
  assert.ok(live.maxRounds >= 1 && live.maxRounds <= SWARM_HARD_MAX_ROUNDS);
  const zero = swarmCaps({ BIOMNI_SWARM_MAX_ROUNDS: "0", BIOMNI_SWARM_MAX_AGENTS: "0" });
  assert.equal(zero.maxRounds, 1);
  assert.equal(zero.maxAgents, 1);
});
