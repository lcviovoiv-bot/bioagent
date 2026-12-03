/**
 * Swarm 开关闸（对齐 INV-02 §1 E1-1 / §2 M5 / §4 第 1 条）。
 *
 * 合同 §七 第一条要求：开关关闭时**接口拒绝**（403 `swarm_disabled`），不是把按钮藏起来。
 * 隐藏按钮只挡住看得见的人；直接 POST 仍然能建计划、批准预算、点 pump 花钱。
 *
 * 本轮改口径（上一轮错了）：
 * - 判定依据从"用户偏好 cookie `bioagent.agent_swarm`"改成**部署级旗标 `agent-swarm`**。
 *   E1-1 在 feature-flag 常量表里逐字取证了键名，全仓没有那个 cookie 名；
 * - 因此本文件不再 import `pref.ts`（那个文件现在只管 `swarm-mode-tried`），
 *   也不导出任何 cookie 名。`parseSwarmEnabled` 一类 cookie 解析器随 cookie 一起删掉。
 *
 * 读/写的区别（既有语义，必须保住）：
 * - 写路径（建计划、批准、pump、steer）旗标关闭时一律 403。它们都会产生新的花费或
 *   新的授权。
 * - 读路径（`GET .../swarm/[swarmId]`）**只放行已批准的 swarm**：用户已经为它付过钱，
 *   关掉旗标不应该让一份跑到一半的结果从界面上消失、连失败原因都看不到；尚未批准
 *   （仍在 `awaiting_approval`）的仍 403，因为放行它等于把批准卡的入口留在暗处。
 *   这一条不在本文件里实现——它在路由里（`approvedAt !== null` 放行），本文件只提供
 *   判定，避免两处各写一份"什么算已批准"。
 *
 * 测试模式的例外见 `swarmEnabledForRequest`：只为旗标落地**之前**就存在的路由测试保留
 * 原行为，显式把旗标配成 false 时仍然关闭。
 */
import { NextResponse } from "next/server";
import { AGENT_SWARM_FLAG, flagIsConfigured, swarmFlagEnabled } from "./flag";

export const SWARM_DISABLED_CODE = "swarm_disabled" as const;

export type SwarmGateVerdict = { ok: true } | { status: 403; code: typeof SWARM_DISABLED_CODE };

/**
 * 唯一的判定函数。路由不自己拼 403：只要有一处复制这段逻辑，就会出现
 * 「plan 关了、approve 忘了关」的半开状态。
 */
export function swarmGateVerdict(input: { enabled: boolean }): SwarmGateVerdict {
  return input.enabled ? { ok: true } : { status: 403, code: SWARM_DISABLED_CODE };
}

/**
 * 请求当前是否启用 swarm。
 *
 * 判定顺序：
 *  1. 旗标 `agent-swarm` 为 true → 开启；
 *  2. 测试模式（`BIOMNI_TEST_MODE=1`，由 `scripts/test-env.ts` 注入）且旗标**未被显式
 *     配置** → 开启。S1b/S2 的路由测试在旗标落地之前就存在，它们不配 `BIOMNI_FEATURE_FLAGS`，
 *     不能因为新增一道闸就整组变 403；
 *  3. 其余全部关闭（生产默认关闭，与合同一致）。
 *
 * 为什么"显式配置"要单独判：把旗标显式写成 `{"agent-swarm":false}` 的部署/测试，
 * 必须拿到 403 —— 否则 403 分支永远测不到，闸就成了"只在没配置时生效"的摆设。
 *
 * `_req` 保留在签名里是为了不改动既有的四处调用点（它们在 `api/agent-runs/**`，
 * 不在本轮的写入边界内）。旗标是部署级事实，与该请求无关，因此这里的参数**刻意不用**。
 */
export function swarmEnabledForRequest(_req: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  if (swarmFlagEnabled(env)) return true;
  if (env.BIOMNI_TEST_MODE === "1" && !flagIsConfigured(AGENT_SWARM_FLAG, env)) return true;
  return false;
}

/** 请求是否被允许进入 swarm 写入路径。 */
export function swarmGateAllows(req: Request, env: NodeJS.ProcessEnv = process.env): boolean {
  return "ok" in swarmGateVerdict({ enabled: swarmEnabledForRequest(req, env) });
}

/** 统一的 403 响应体；与其它路由一样禁止缓存，避免关闭后仍被客户端复用。 */
export function swarmDisabledResponse(): NextResponse {
  return NextResponse.json(
    { error: SWARM_DISABLED_CODE },
    { status: 403, headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * 读路径的判定（既有语义，从 `agent-runs/[id]/swarm/[swarmId]/route.ts` 抽上来复用）。
 *
 *   - 旗标开 → 放行；
 *   - 旗标关 + run 已批准（`approvedAt !== null`）→ 放行。用户为它付过钱，关掉旗标
 *     不该让一份跑到一半的结果从界面上消失、连失败原因都看不到；
 *   - 旗标关 + 尚未批准（还在等批准卡）→ 403。放行它等于把批准入口留在暗处；
 *   - 旗标关 + 这个会话根本不是 swarm（没有 run）→ 放行。读一棵普通会话的（空）树
 *     不涉及任何 swarm 花费，没有理由连普通会话的树接口都拒掉。
 *
 * 归属检查必须在调用这里**之前**做完：否则"这个会话存不存在"会被 403/200 的差别泄露。
 */
export function swarmReadVerdict(input: { enabled: boolean; approved: boolean; hasRun: boolean }): SwarmGateVerdict {
  if (input.enabled) return { ok: true };
  if (!input.hasRun) return { ok: true };
  return input.approved ? { ok: true } : { status: 403, code: SWARM_DISABLED_CODE };
}
