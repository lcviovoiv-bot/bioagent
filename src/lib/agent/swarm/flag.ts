/**
 * swarm 的旗标消费层（对齐 INV-02 §1 E1-1 / §2 M5 / §4 第 1 条）。
 *
 * 键名是 **`agent-swarm`**（连字符），不是 `bioagent.agent_swarm`。
 * INV-02 E1-1 在 feature-flag 常量表里逐字取证：`s="agent-swarm"`；全仓 56 个
 * chunk 内 `bioagent.agent_swarm` 字面量 0 命中。上一轮我方把这个键写成了
 * cookie 名，本轮按取证结论改回旗标。
 *
 * 三件事严格分开，不合并：
 *   1. **旗标**（部署级、本文件）：这个部署允不允许 swarm 这个能力；
 *   2. **会话布尔位** `agent_swarm`（请求体字段，E1-2）：这一轮会话是不是 swarm；
 *   3. **免费档闸**（`src/components/swarm/swarm-toggle.tsx`）：能不能点开。
 * 把三者合成一个判断，就会出现"旗标关了但会话是 swarm"时不知道听谁的。
 *
 * `src/lib/flags.ts` 是 A05 的地盘（团队/分享旗标），本文件**不导入也不修改**它：
 * 两边各自读同一个 `BIOMNI_FEATURE_FLAGS` 环境变量，只是键集合与默认值不同
 * ——`flags.ts` 的两个键默认 true（上游实测账号是开的），本文件的键默认 **false**
 * （swarm 是 beta 能力，没显式打开就不该花钱）。
 */

/** 旗标键名（连字符，逐字对齐 E1-1）。 */
export const AGENT_SWARM_FLAG = "agent-swarm" as const;
/** 单 agent 自动委派开关的键名（E1-1 同一张常量表）。 */
export const SUB_AGENTS_FLAG = "enable-general-subagents" as const;

/** 从 `BIOMNI_FEATURE_FLAGS` 读一个部署级布尔旗标；缺省 false，写坏也 false。 */
export function readBooleanFlag(key: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.BIOMNI_FEATURE_FLAGS?.trim();
  if (!raw) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // 配置写坏了按未开启处理：旗标不该让请求 500，更不该在坏配置下放行花钱路径。
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const value = (parsed as Record<string, unknown>)[key];
  return value === true;
}

/**
 * 这个部署是否显式配置过该键。
 *
 * 只为一个场景存在：测试模式（`BIOMNI_TEST_MODE=1`）下，S1b/S2 那些**早于旗标**
 * 写成的路由测试只带 Bearer、不配旗标，不能因为新增一道闸就整组变 403。
 * 显式配成 `false` 时仍然关闭，所以 403 分支依旧可测（见 `gate.ts`）。
 */
export function flagIsConfigured(key: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.BIOMNI_FEATURE_FLAGS?.trim();
  if (!raw) return false;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
    return typeof (parsed as Record<string, unknown>)[key] === "boolean";
  } catch {
    return false;
  }
}

/** `agent-swarm` 旗标。 */
export function swarmFlagEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return readBooleanFlag(AGENT_SWARM_FLAG, env);
}

/** `enable-general-subagents` 旗标（单 agent 的自动委派，与 swarm 无关）。 */
export function subAgentsFlagEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return readBooleanFlag(SUB_AGENTS_FLAG, env);
}

export interface RunSwitches {
  /** 发给服务端的 `agent_swarm` 布尔位（snake_case，E1-2）。 */
  agent_swarm: boolean;
  /** 这条路径是否被允许：旗标关闭时只有"已经是 swarm 的会话"能继续。 */
  allowed: boolean;
  /** 为什么不允许（日志与提示用）；允许时为空串。 */
  reason: "flag_off" | "";
}

/**
 * 单 Agent 侧接线的**唯一入口**：旗标 + 会话布尔位 → 请求里的 `agent_swarm`。
 *
 * 优先级刻意是「会话位优先于旗标」：
 *   - `sessionFlag === true`：这个会话已经是 swarm（用户之前开过、或从子会话点进来）。
 *     此时把请求发成非 swarm 会让它变成"普通会话 + 一堆孤儿成员会话"。所以
 *     `agent_swarm` 保持 true，并且**放行**（`allowed: true`）——已经批准的读/写路径
 *     不因为旗标被关掉就半途失联（`gate.ts` 的既有语义）。
 *   - `sessionFlag` 为 false/缺省：完全跟随旗标。旗标关 → 不发 `agent_swarm`
 *     且 `allowed: false`，调用方据此不给用户显示开关、也不发请求。
 *
 * 注意返回值永远带 `agent_swarm`（不是可选字段）：调用方把它展开进请求体即可，
 * 不需要再判一次"要不要带这个字段"——那正是两份判断开始漂移的地方。
 */
export function resolveRunSwitches(input: { flag: boolean; sessionFlag?: boolean | null }): RunSwitches {
  if (input.sessionFlag === true) return { agent_swarm: true, allowed: true, reason: "" };
  if (input.flag) return { agent_swarm: true, allowed: true, reason: "" };
  return { agent_swarm: false, allowed: false, reason: "flag_off" };
}

/** 便捷组合：直接按进程环境解析。UI 服务端组件与 API 路由都用它，避免各拼一次参数。 */
export function runSwitchesForEnv(
  sessionFlag: boolean | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): RunSwitches {
  return resolveRunSwitches({ flag: swarmFlagEnabled(env), sessionFlag: sessionFlag ?? null });
}
