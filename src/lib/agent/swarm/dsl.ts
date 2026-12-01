/**
 * ```swarm 块的语言层（isomorphic）。
 *
 * 对齐 INV-02 §1 E1-6：商业版的拓扑不是请求体字段，而是模型在助手消息里产出的
 * 一个 ```swarm markdown 代码块；前端只做「取出块 → zod 严格校验 → 画图」。
 * 所以这里只有三件事，全部是纯函数：
 *
 *   1. `parseSwarmBlock(text)` —— 从整段 markdown 里取出块并校验，供渲染器与
 *      「这条消息是不是一份计划」两个调用点共用；
 *   2. `swarmTotals(plan)` —— 名额口径：`effective(name) = count(name) ×
 *      effective(under(name))`，`total = Σ effective(name) where kind==="task"`
 *      （INV-02 §2 M4 / §4 第 6 条）。它只是「预期 agent 数」的展示口径，不是限流；
 *   3. `effectiveCount(plan, name)` —— 单节点名额的显式契约（见下方注释）。
 *
 * 本模块**不重写** `plan.ts` 的 schema：schema 是唯一的严格性问题出处，重写一份
 * 就会出现「服务端收了一份、前端画了另一份」的漂移。这里只做取块与汇总。
 *
 * 只依赖 `plan.ts`（它只依赖 zod），不 import 任何 `next/server` 或 `node:*`：
 * 同一份代码要在浏览器（`src/components/swarm/swarm-dsl.ts` 再导出）与服务端
 * （报告、pump、API）两端跑，且两端结果必须一致（`tests/swarm/a04-dsl.test.ts`
 * 对同一份输入跑两个入口并逐字段比对）。
 */
import {
  MAX_AGENTS_PER_SWARM,
  PLAN_ROOT_ID,
  SWARM_SOURCE,
  SwarmPlanSchema,
  buildSwarmEdges,
  effectiveCounts,
  safeParseSwarmPlan,
  type SwarmEdge,
  type SwarmPlan,
} from "./plan";

/** 允许的取块失败原因。每一条都能让调用方决定「退回代码块原文」而不是画半张图。 */
export type SwarmBlockErrorCode = "no_block" | "empty_block" | "invalid_json" | "schema_invalid";

export interface SwarmBlockError {
  code: SwarmBlockErrorCode;
  message: string;
}

export interface SwarmBlockParse {
  ok: boolean;
  /** 解析成功时的计划；失败时为 null（绝不返回半份）。 */
  plan: SwarmPlan | null;
  /** 「预期 agent 数」：`task` 类节点的 effective 计数之和（E1-6 的 `i6()` 口径）。 */
  total: number;
  /** 图边集；失败时为空数组。 */
  edges: SwarmEdge[];
  error?: SwarmBlockError;
}

/**
 * 匹配一个 ```swarm 块。语言标记必须**恰好**是 `swarm`（E1-6：渲染器按
 * `className === "language-swarm"` 判定），块体非贪婪取到第一个收尾围栏为止。
 *
 * 为什么用全局扫描而不是整段锚定：助手消息通常是「说明文字 + 计划块 + 说明文字」，
 * 块既不在开头也不在结尾。`ui.ts` 的 `parseSwarmFence` 处理的是 markdown 已经切好
 * 的**单个** code 节点，两者职责不同、互不替代。
 *
 * `g` 标志的正则有 `lastIndex` 状态，所以每次调用都在局部重建一份，避免两次解析
 * 相互污染（并发请求下这是真实存在的串行化 bug）。
 */
export function extractSwarmBlocks(text: string): string[] {
  if (typeof text !== "string" || text.length === 0) return [];
  const re = /```[ \t]*swarm[ \t]*\r?\n([\s\S]*?)```/g;
  const blocks: string[] = [];
  for (let match = re.exec(text); match; match = re.exec(text)) {
    blocks.push(match[1]);
  }
  return blocks;
}

/**
 * 一份消息里可能有多个 ```swarm 块（模型自我修正时会重发一份）。取**最后一个**：
 * 后发的才是它最后认可的那份计划，取第一个会把已被否决的版本画出来。
 */
export function lastSwarmBlockBody(text: string): string | null {
  const blocks = extractSwarmBlocks(text);
  return blocks.length > 0 ? blocks[blocks.length - 1] : null;
}

function describeIssues(issues: { path: PropertyKey[]; message: string }[]): string {
  return issues
    .slice(0, 3)
    .map((issue) => `${issue.path.map(String).join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

/**
 * 从一段 markdown（或裸 JSON）里解析 swarm 计划。
 *
 * 容错边界与上游一致（INV-02 E1-6 / `.strict()`）：**多余字段整份拒绝**，不做字段
 * 裁剪——裁剪会让「模型写错字段」变成一张看起来对的图，比报错更危险。
 *
 * `no_block` 与 `schema_invalid` 必须分开：前者表示这条消息不是计划（正常消息，
 * 不该出现任何错误提示），后者表示它想当计划但写错了（要退回代码块并说明）。
 *
 * 没有围栏时按裸 JSON 再试一次：消息可能只贴了 JSON（回放、测试样本、工具输出）。
 * 兜底只在整段文本以 `{` 开头时生效，避免把散文里的花括号当计划。
 */
export function parseSwarmBlock(text: string): SwarmBlockParse {
  const raw = typeof text === "string" ? text : "";
  const body = lastSwarmBlockBody(raw);

  if (body === null) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("{")) {
      return {
        ok: false,
        plan: null,
        total: 0,
        edges: [],
        error: { code: "no_block", message: "the message carries no ```swarm block" },
      };
    }
    return parseSwarmBlockBody(trimmed);
  }
  if (body.trim().length === 0) {
    return {
      ok: false,
      plan: null,
      total: 0,
      edges: [],
      error: { code: "empty_block", message: "the ```swarm block is empty" },
    };
  }
  return parseSwarmBlockBody(body);
}

/** 只校验块体本身（已剥围栏）。分开导出，便于 markdown 渲染器按 code 节点调用。 */
export function parseSwarmBlockBody(body: string): SwarmBlockParse {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      plan: null,
      total: 0,
      edges: [],
      // 不用模板字符串：正文里的三个反引号会提前闭合模板，esbuild 直接报语法错。
      error: {
        code: "invalid_json",
        message: "the swarm block is not valid JSON: " + message.slice(0, 160),
      },
    };
  }
  // 先跑 schema 拿 issues，再交给 `safeParseSwarmPlan` 取同一份判定结果：只解析一次
  // 数据，但错误信息来自同一次 `safeParse` 的 issues，两处不会各自解释一遍字段。
  const parsed = SwarmPlanSchema.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      plan: null,
      total: 0,
      edges: [],
      error: { code: "schema_invalid", message: describeIssues(parsed.error.issues) },
    };
  }
  const plan = safeParseSwarmPlan(value);
  if (!plan) {
    // 理论上不可达（同一份 schema 刚判定通过），保留分支是为了不让 `null` 静默穿透。
    return {
      ok: false,
      plan: null,
      total: 0,
      edges: [],
      error: { code: "schema_invalid", message: "plan did not survive a second validation pass" },
    };
  }
  const totals = swarmTotals(plan);
  return { ok: true, plan, total: totals.effective, edges: buildSwarmEdges(plan) };
}

export interface SwarmTotals {
  /** 声明的节点数（未乘扇出）。 */
  declared: number;
  /** 预期 agent 数：`task` 类节点的 effective 之和。 */
  effective: number;
  /** 每个节点的 effective 计数（含 `step` / `decision`），便于逐节点展示。 */
  perNode: Record<string, number>;
  /** 是否超过计划语言的 1000 上限（与 `plan.ts` 同一个常量，不另写数字）。 */
  exceedsCap: boolean;
}

/**
 * 名额汇总。
 *
 * 口径出处：INV-02 §2 M4 / §4 第 6 条 —— `effective(name) = count(name) ×
 * effective(under(name))`，`total = Σ effective(name) where kind === "task"`。
 *
 * 三处刻意选择：
 * - `under` 指向不存在的节点：**截断**，不抛错。`.strict()` 只管字段名，不管引用
 *   完整性；读侧必须容忍 dangling，否则一条悬空引用会让整张图消失。
 * - `under` 成环：同样截断，且不递归到栈溢出（环由 visited 集合在 `plan.ts` 里挡住）。
 * - 只对 `kind === "task"` 求和：`step` / `decision` 不起 agent（E1-6 的 `i6()` 口径）。
 *   把它们算进总数会让「预计 60 个 agent」变成一句谎话。
 */
export function swarmTotals(plan: SwarmPlan): SwarmTotals {
  const counts = effectiveCounts(plan);
  const perNode: Record<string, number> = {};
  let effective = 0;
  for (const task of plan.tasks) {
    const count = counts.get(task.name) ?? task.count;
    perNode[task.name] = count;
    if (task.kind === "task") effective += count;
  }
  return {
    declared: plan.tasks.length,
    effective,
    perNode,
    exceedsCap: effective > MAX_AGENTS_PER_SWARM,
  };
}

/**
 * 单节点名额的显式契约。
 *
 *   - `name` 不在计划里 → 0（调用方不必先判存在性）；
 *   - 否则 = 自己的 `count` × 沿 `under` 链的祖先 `count` 连乘；
 *   - 链在「`under` 不存在」或「回到本次已走过的节点（成环）」处**截断**，
 *     不递归到栈溢出（`tests/swarm/a04-dsl.test.ts` 用 A→B→C→A 钉住这一点）。
 *
 * 与 `effectiveCounts` 同源：单独查一个节点时走同一张表，避免两套递归各自解释环。
 */
export function effectiveCount(plan: SwarmPlan, name: string): number {
  if (!plan.tasks.some((task) => task.name === name)) return 0;
  return effectiveCounts(plan).get(name) ?? 0;
}

/** 计划里 `task` 类节点的名字，供「哪些节点真的会起 agent」的展示使用。 */
export function swarmTaskNames(plan: SwarmPlan): string[] {
  return plan.tasks.filter((task) => task.kind === "task").map((task) => task.name);
}

/** 重新导出，让两端只 import 一个模块也能拿到围栏标签与虚拟根节点名。 */
export { PLAN_ROOT_ID, SWARM_SOURCE };
export type { SwarmEdge, SwarmPlan };
