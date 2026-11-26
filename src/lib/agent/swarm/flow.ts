/**
 * S7：把「目标 → 计划 → 批准 → 执行 → 结果」这条链在客户端串起来时用到的**纯逻辑**。
 *
 * 之所以单独成文件而不是写进组件：本项目没有 DOM 快照基建，S6 的验收就是靠把判断
 * 抽成纯函数来锁住的（见 `ui.ts` 顶注释）。这里继续同一套办法，把三件最容易接错的
 * 事变成可断言的函数：
 *
 * 1. **三层闸**（旗标 / 偏好 / 套餐）的判定与三种不同的不可用原因；
 * 2. decompose 的五个错误码 → 不同文案，且 403 `swarm_disabled` 绝不能被显示成
 *    「执行器不可用」——那是用户自己关的开关；
 * 3. 批准动作的请求顺序必须是 `POST plan` → `POST approve`：批准卡上没有 swarmId
 *    之前，approve 无从发出；顺序反过来只会在服务端换一个 404。
 */
import type { MessageKey } from "@/lib/i18n/messages";
import type { SwarmPlan } from "./plan";

/* ---------------------------------------------------------------- *
 * 三层闸
 * ---------------------------------------------------------------- */

export type SwarmPlanTier = "free" | "pro";

export type SwarmUiGate =
  | { ok: true }
  | {
      ok: false;
      /**
       * - `flag_off`：部署级旗标 `agent-swarm` 关闭，整条特性未开放；
       * - `free_plan`：免费档没有集群额度（`pricing_tier === "free"`）；
       * - `pref_off`：用户自己的偏好没开（cookie `bioagent.agent_swarm`）。
       */
      reason: "flag_off" | "free_plan" | "pref_off";
      messageKey: MessageKey;
    };

/**
 * 三层闸的**唯一**客户端判定。顺序有意固定：
 *
 * 1. 旗标先于一切——部署没开，后面两层都不用问，文案也不能暗示「升个级就行」；
 * 2. 套餐先于偏好——免费档即使把开关打开也换不来一次可执行的 run，先说要升级；
 * 3. 偏好最后——用户自己能立刻改的那一层，放在最后才是「还差一步」。
 *
 * 服务端仍会独立判一次（`gate.ts`）；这里只是**解释原因**，不是权限。
 */
export function swarmUiGate(input: {
  flagOn: boolean;
  plan: SwarmPlanTier;
  prefOn: boolean;
}): SwarmUiGate {
  if (!input.flagOn) return { ok: false, reason: "flag_off", messageKey: "swarm.flow.gateFlag" };
  if (input.plan === "free") return { ok: false, reason: "free_plan", messageKey: "swarm.flow.gateFree" };
  if (!input.prefOn) return { ok: false, reason: "pref_off", messageKey: "swarm.flow.gatePref" };
  return { ok: true };
}

/* ---------------------------------------------------------------- *
 * decompose 失败 → 文案
 * ---------------------------------------------------------------- */

/**
 * 五个解析错误码各自一句；另外三类是**路由级**失败，不能混进解析错误里：
 *
 * - 403 `swarm_disabled`：开关闸，文案必须说「开关已关闭」；
 * - 503 `decompose_unavailable` / `runner_unavailable`：执行器/规划器没配；
 * - 其余（`goal_required` / `run_not_terminal` / `not_found` …）统一显示原文码。
 */
export function decomposeFailureKey(input: { status: number; code: string }): MessageKey {
  const { status, code } = input;
  if (code === "swarm_disabled" || status === 403) return "swarm.flow.disabled";
  if (code === "runner_unavailable" || code === "decompose_unavailable" || status === 503) {
    return "swarm.flow.runnerUnavailable";
  }
  switch (code) {
    case "not_json":
      return "swarm.flow.notJson";
    case "schema_invalid":
      return "swarm.flow.schemaInvalid";
    case "unknown_reference":
      return "swarm.flow.unknownReference";
    case "agents_over_cap":
      return "swarm.flow.agentsOverCap";
    case "rounds_out_of_range":
      return "swarm.flow.roundsOutOfRange";
    default:
      return "swarm.flow.decomposeFailed";
  }
}

/* ---------------------------------------------------------------- *
 * 父 run 的取得
 * ---------------------------------------------------------------- */

/** 与 `lib/agent/swarm/run.ts` 的 `TERMINAL_AGENT_RUN_STATUSES` 同口径（客户端不引服务端模块）。 */
export const TERMINAL_RUN_STATUSES: ReadonlySet<string> = new Set(["completed", "failed", "cancelled"]);

export interface SwarmRunOption {
  id: string;
  status: string;
  conversationId?: string | null;
  createdAt?: string | null;
}

/**
 * 从会话的运行列表里挑出 swarm 的父 run。
 *
 * 为什么是「挑」而不是「刚发的那条消息」：本项目聊天一轮产出的是一条 **Message**，
 * 不是 `AgentRun`；`AgentRun` 只出现在真正提交了执行的工作流（文献复现、定时任务、
 * 运行台提交）里。swarm 的合同是「对一份**已完成**的结果再跑一遍」，所以父 run
 * 必须是该会话里最近一条**终态**的 run。列表按 createdAt desc 返回，这里再兜一次序，
 * 不依赖服务端顺序。
 */
export function newestTerminalRun<T extends SwarmRunOption>(runs: readonly T[]): T | null {
  const candidates = runs
    .filter((run) => TERMINAL_RUN_STATUSES.has(run.status))
    .sort((a, b) => {
      const at = a.createdAt ? Date.parse(a.createdAt) : 0;
      const bt = b.createdAt ? Date.parse(b.createdAt) : 0;
      return bt - at;
    });
  return candidates[0] ?? null;
}

/** 会话里最新的 run 还在跑（没有终态 run 但有非终态）时，给用户的解释与「稍后再试」一致。 */
export function hasLiveRun(runs: readonly SwarmRunOption[]): boolean {
  return runs.some((run) => !TERMINAL_RUN_STATUSES.has(run.status));
}

/* ---------------------------------------------------------------- *
 * 批准：plan → approve
 * ---------------------------------------------------------------- */

export interface SwarmApprovalFailure {
  stage: "plan" | "approve";
  status: number;
  code: string;
}

export type SwarmApprovalResult =
  | {
      ok: true;
      swarmId: string;
      planRevision: number;
      repeatIfEvaluable: boolean;
      /** 原始 approve 响应，调用方决定要不要立刻重新拉一次视图。 */
      body: unknown;
    }
  | { ok: false; failure: SwarmApprovalFailure };

export type SwarmFetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * 用户按下「批准」后真正发生的事：先 `POST /swarm/plan` 落库拿到 `swarmId`，
 * 再 `POST /swarm/[swarmId]/approve` 承诺成本。
 *
 * 两件事必须由同一个用户动作驱动：只有 plan 没有 approve 会留下一份
 * `awaiting_approval` 的孤儿；只有 approve 没有 plan 则没有 swarmId。
 * 这里**不自动重试**，也不把 plan 的失败伪装成 approve 的失败——失败阶段要如实报出。
 */
export async function createAndApproveSwarm(input: {
  runId: string;
  goal: string;
  plan: SwarmPlan;
  maxAgents: number;
  maxRounds: number;
  scope?: Record<string, unknown> | null;
  /**
   * 额外的请求头。调用方在浏览器里必须传 `authHeaders()`：本部署的会话既可能走
   * cookie，也可能只带 `X-User-Id` / `Bearer`（见 `lib/client-auth`）。这两个 POST
   * 如果漏掉鉴权头，表现是「生成计划能过、批准 401」，比整条链路都 401 更难定位。
   */
  headers?: HeadersInit;
  fetchImpl?: SwarmFetch;
}): Promise<SwarmApprovalResult> {
  const doFetch: SwarmFetch = input.fetchImpl ?? ((url, init) => fetch(url, init));
  const base = `/api/agent-runs/${encodeURIComponent(input.runId)}/swarm`;
  const postHeaders = (): Headers => {
    const headers = new Headers(input.headers);
    headers.set("content-type", "application/json");
    return headers;
  };

  let planResponse: Response;
  try {
    planResponse = await doFetch(`${base}/plan`, {
      method: "POST",
      headers: postHeaders(),
      cache: "no-store",
      body: JSON.stringify({
        goal: input.goal,
        plan: input.plan,
        ...(input.scope ? { scope: input.scope } : {}),
      }),
    });
  } catch {
    return { ok: false, failure: { stage: "plan", status: 0, code: "network_error" } };
  }
  const planBody = (await planResponse.json().catch(() => null)) as {
    error?: unknown;
    swarm?: { id?: unknown; planRevision?: unknown };
    repeatIfEvaluable?: unknown;
  } | null;
  if (!planResponse.ok) {
    return {
      ok: false,
      failure: {
        stage: "plan",
        status: planResponse.status,
        code: typeof planBody?.error === "string" ? planBody.error : `http_${planResponse.status}`,
      },
    };
  }
  const swarmId = typeof planBody?.swarm?.id === "string" ? planBody.swarm.id : "";
  const planRevision = Number(planBody?.swarm?.planRevision);
  if (!swarmId || !Number.isInteger(planRevision)) {
    return { ok: false, failure: { stage: "plan", status: planResponse.status, code: "plan_response_invalid" } };
  }

  let approveResponse: Response;
  try {
    approveResponse = await doFetch(`${base}/${encodeURIComponent(swarmId)}/approve`, {
      method: "POST",
      headers: postHeaders(),
      cache: "no-store",
      body: JSON.stringify({
        planRevision,
        maxAgents: input.maxAgents,
        maxRounds: input.maxRounds,
      }),
    });
  } catch {
    return { ok: false, failure: { stage: "approve", status: 0, code: "network_error" } };
  }
  const approveBody = (await approveResponse.json().catch(() => null)) as { error?: unknown } | null;
  if (!approveResponse.ok) {
    return {
      ok: false,
      failure: {
        stage: "approve",
        status: approveResponse.status,
        code: typeof approveBody?.error === "string" ? approveBody.error : `http_${approveResponse.status}`,
      },
    };
  }

  return {
    ok: true,
    swarmId,
    planRevision,
    repeatIfEvaluable: planBody?.repeatIfEvaluable === true,
    body: approveBody,
  };
}

/** 批准失败也要给一句人话；`agents_over_cap` 与开关关闭是两种不同的处置。 */
export function approvalFailureKey(failure: SwarmApprovalFailure): MessageKey {
  if (failure.code === "swarm_disabled" || failure.status === 403) return "swarm.flow.disabled";
  if (failure.code === "agents_over_cap") return "swarm.flow.agentsOverCap";
  return failure.stage === "plan" ? "swarm.flow.planFailed" : "swarm.flow.approveFailed";
}

/* ---------------------------------------------------------------- *
 * 轮询与推进
 * ---------------------------------------------------------------- */

/** 还在推进中的 swarm 状态（与 `OPEN_SWARM_STATUSES` 同口径）。 */
export const LIVE_SWARM_STATUSES: ReadonlySet<string> = new Set([
  "planning",
  "awaiting_approval",
  "running",
  "paused",
  "synthesizing",
]);

export function swarmIsLive(status: string | undefined | null): boolean {
  return typeof status === "string" && LIVE_SWARM_STATUSES.has(status);
}

/* ---------------------------------------------------------------- *
 * 轮询退避
 * ---------------------------------------------------------------- */

/** 首次轮询等 2s（批准后第一屏要快），最长 15s（一次成员回合通常远超 4s）。 */
export const POLL_BASE_MS = 2000;
export const POLL_MAX_MS = 15000;
/** 没推进时的放大系数：2s → 3.4s → 5.8s → 9.8s → 15s 封顶。 */
export const POLL_FACTOR = 1.7;

/**
 * 下一次轮询该等多久。
 *
 * **有推进就回基线**：`pump` 只要让状态/轮次/成员数变化，说明服务端正在干活，
 * 固定 4s 才是最跟手的；**没推进就放大**：`running` 里一个成员可能跑十几秒，
 * 期间每 4s 打一次 `pump` + `GET` 只是白烧请求和数据库连接（一次 tick 两个请求，
 * 十个标签页就是二十个）。退避上限固定，避免长时间空闲后一下睡太久导致「结果出来了
 * 但界面不动」。
 *
 * 纯函数，便于断言；调用方只负责把 `progressed` 算对。
 */
export function nextPollDelay(input: { current: number; progressed: boolean }): number {
  const current = Number.isFinite(input.current) && input.current > 0 ? input.current : POLL_BASE_MS;
  if (input.progressed) return POLL_BASE_MS;
  return Math.min(POLL_MAX_MS, Math.round(current * POLL_FACTOR));
}

/**
 * 一次视图快照的「推进指纹」。比较它比比较整个对象便宜，也不会因为 `updatedAt`
 * 之类的字段抖动而误判成推进。
 */
export function swarmProgressKey(view: {
  status?: string | null;
  round?: number | null;
} | null | undefined, memberCount: number): string {
  return `${view?.status ?? ""}|${view?.round ?? 0}|${memberCount}`;
}

