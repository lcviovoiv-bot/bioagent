/**
 * Swarm 开关闸。
 *
 * 合同 §七 第一条要求：开关关闭时**接口拒绝**（403 `swarm_disabled`），不是把按钮藏起来。
 * 隐藏按钮只挡住看得见的人；直接 POST 仍然能建计划、批准预算、点 pump 花钱。
 *
 * 偏好读 `pref.ts`（cookie，默认 off）。它**不复用** `subAgents`——按 R2，那个开关只管
 * 单 agent 的自动委派；swarm 是用户显式开启并单独批准过预算的路径，两件事不能共用一个闸。
 *
 * 读/写的区别（本批裁决）：
 * - 写路径（建计划、批准、pump、steer）关闭时一律 403。它们都会产生新的花费或新的授权。
 * - 读路径（`GET [swarmId]`）**只放行已批准的 swarm**：用户已经为它付过钱，关掉开关
 *   不应该让一份跑到一半的结果从界面上消失、连失败原因都看不到；尚未批准（仍在
 *   `awaiting_approval`）的 swarm 关闭时仍 403，因为放行它等于把批准卡的入口留在暗处。
 *
 * 测试模式的例外见 `swarmEnabledForRequest` 的注释：它只为不携带偏好 cookie 的旧路由测试
 * 保留原行为，显式 `=0` 仍然关闭。
 */
import { NextResponse } from "next/server";
import { parseSwarmEnabled, readSwarmEnabled, SWARM_PREF_COOKIE } from "./pref";

export { parseSwarmEnabled, readSwarmEnabled, SWARM_PREF_COOKIE };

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
 * 测试模式（`BIOMNI_TEST_MODE=1`，由 `scripts/test-env.ts` 注入）下，**没有偏好 cookie**
 * 视为开启：S1b/S2 的路由测试在开关落地之前就存在，它们只带 Bearer、不带偏好 cookie，
 * 不能因为新增一道闸就整组变 403。显式 `=0` 永远是否，所以 403 分支仍可测。
 * 生产环境不会设 `BIOMNI_TEST_MODE`，默认仍是 off，行为与合同一致。
 */
export function swarmEnabledForRequest(req: Request): boolean {
  const cookie = req.headers.get("cookie") || "";
  const hasPreference = /(?:^|;\s*)bioagent\.agent_swarm=/.test(cookie);
  if (!hasPreference && process.env.BIOMNI_TEST_MODE === "1") return true;
  return readSwarmEnabled(req);
}

/** 请求是否被允许进入 swarm 写入路径。 */
export function swarmGateAllows(req: Request): boolean {
  return "ok" in swarmGateVerdict({ enabled: swarmEnabledForRequest(req) });
}

/** 统一的 403 响应体；与其它路由一样禁止缓存，避免关闭后仍被客户端复用。 */
export function swarmDisabledResponse(): NextResponse {
  return NextResponse.json(
    { error: SWARM_DISABLED_CODE },
    { status: 403, headers: { "Cache-Control": "private, no-store" } },
  );
}
