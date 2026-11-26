import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { TERMINAL_AGENT_RUN_STATUSES } from "@/lib/agent/swarm/run";
import { SWARM_HARD_MAX_ROUNDS, swarmCaps } from "@/lib/agent/swarm/config";
import { swarmDisabledResponse, swarmGateAllows } from "@/lib/agent/swarm/gate";
import { decomposeSwarm } from "@/lib/agent/swarm/decompose";
import { swarmPlannerFromEnv } from "@/lib/agent/swarm/decompose-runner";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_BODY_BYTES = 8 * 1024;
const MAX_GOAL_CHARS = 4000;

function fail(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers });
}

/**
 * `POST /api/agent-runs/[id]/swarm/decompose`
 *
 * 目标 → 计划。**不写库**：产出物交给调用方，落库仍走 `POST /swarm/plan`。
 * 这样重跑 decompose 不会留下孤儿 `SwarmRun`，批准前反复调整计划也只花模型调用
 * 的钱，不产生任何可执行的 run。
 *
 * 三道顺序有讲究的检查：
 *  1. 开关闸（403）——关掉 swarm 的人不该为一次「生成计划」付钱；
 *  2. 执行器（503）——没配执行器就连模型都不会被调用，与 pump 在认领前 503 同口径；
 *  3. 上限（422）——请求的 `maxAgents`/`maxRounds` 超过部署上限时**先拒**，不花一次调用
 *     去换一份注定要被拒的计划。
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID.test(id)) return fail({ error: "invalid_id" }, 400);

  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }

  try {
    assertSameOrigin(req);
    if (!swarmGateAllows(req)) return swarmDisabledResponse();

    const run = await prisma.agentRun.findFirst({
      where: { id, userId },
      select: { id: true, status: true, conversationId: true },
    });
    if (!run) return fail({ error: "not_found" }, 404);
    // 与建计划同一条规则：swarm 是对已完成结果再跑一遍，不是给活着的 run 加长。
    if (!TERMINAL_AGENT_RUN_STATUSES.has(run.status)) {
      return fail({ error: "run_not_terminal", status: run.status }, 409);
    }

    const body = await readJsonObject(req, MAX_BODY_BYTES);
    const goal = typeof body.goal === "string" ? body.goal.trim() : "";
    if (!goal) return fail({ error: "goal_required" }, 400);
    if (goal.length > MAX_GOAL_CHARS) return fail({ error: "goal_too_long" }, 400);

    const caps = swarmCaps();
    const maxAgents = intOr(body.maxAgents, caps.maxAgents);
    if (maxAgents === null || maxAgents > caps.maxAgents) {
      return fail({ error: "agents_over_cap", cap: caps.maxAgents }, 422);
    }
    const maxRounds = intOr(body.maxRounds, caps.maxRounds);
    if (maxRounds === null || maxRounds < 1 || maxRounds > SWARM_HARD_MAX_ROUNDS) {
      return fail({ error: "rounds_out_of_range", min: 1, max: SWARM_HARD_MAX_ROUNDS }, 422);
    }

    const hints = Array.isArray(body.hints)
      ? body.hints.filter((h): h is string => typeof h === "string").slice(0, 20)
      : [];

    const result = await decomposeSwarm(
      { planner: swarmPlannerFromEnv({ userId, parentRunId: run.id, conversationId: run.conversationId }), budgetFen: caps.memberBudgetFen },
      { goal, scope: body.scope, maxAgents, maxRounds, hints },
    );
    if (!result.ok) {
      return fail(result.detail === undefined ? { error: result.code } : { error: result.code, detail: result.detail }, result.status);
    }

    // 形状与 `POST /swarm/plan` 的响应对齐，客户端可以直接把这一份喂给建计划接口。
    return NextResponse.json(
      {
        plan: result.plan,
        declaredNodes: result.declaredNodes,
        effectiveAgents: result.effectiveAgents,
        repeatIf: result.repeatIf,
        repeatIfEvaluable: result.repeatIfEvaluable,
        limits: { maxAgents, maxRounds },
        /**
         * 每个成员的预算上界（分）。批准卡要展示「预算上界」这个承诺，
         * 但部署上限只存在于服务端环境变量里；不回传的话前端只能显示「—」。
         * 这是部署值，不是计划里的数字。
         */
        budgetFen: caps.memberBudgetFen,
      },
      { headers },
    );
  } catch (error) {
    if (error instanceof SettingsHttpError) return fail({ error: error.code }, error.status);
    return fail({ error: "decompose_unavailable" }, 503);
  }
}

/** 非数字 / 非正整数一律返回 null，交给调用方按 422 处理，不做「取个近似值」。 */
function intOr(input: unknown, fallback: number): number | null {
  if (input === undefined || input === null) return fallback;
  const value = Number(input);
  if (!Number.isFinite(value)) return null;
  const int = Math.floor(value);
  return int >= 1 ? int : null;
}
