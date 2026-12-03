import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { MAX_PLAN_BODY_BYTES, OPEN_SWARM_STATUSES, TERMINAL_AGENT_RUN_STATUSES, readCreatePlan, swarmView } from "@/lib/agent/swarm/run";
import { parseRepeatCondition } from "@/lib/agent/swarm/select";
import { swarmDisabledResponse, swarmGateAllows } from "@/lib/agent/swarm/gate";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function fail(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers });
}

/**
 * `POST /api/agent-runs/[id]/swarm/plan`
 *
 * Stores a plan and parks the run in `awaiting_approval`. Nothing is created or
 * spent here: the only writes are the `SwarmRun` row itself.
 *
 * The plan arrives in the body because the lead prompt (`lead.decompose`) is S2.
 * When it lands it will call this same validator on the model's output, so the
 * strict write-side checks are already in force.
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
    // 开关关闭时创建计划也是拒绝，不是隐藏：这张卡一旦存在就会通往批准与花费。
    if (!swarmGateAllows(req)) return swarmDisabledResponse();
    // The parent run must be this user's, and must have stopped: a swarm is a
    // second pass over a finished result, not a way to extend a live run.
    const run = await prisma.agentRun.findFirst({
      where: { id, userId },
      select: { id: true, status: true, projectId: true, conversationId: true },
    });
    if (!run) return fail({ error: "not_found" }, 404);
    if (!TERMINAL_AGENT_RUN_STATUSES.has(run.status)) {
      return fail({ error: "run_not_terminal", status: run.status }, 409);
    }

    const parsed = readCreatePlan(await readJsonObject(req, MAX_PLAN_BODY_BYTES));
    if (!parsed.ok) {
      return fail(parsed.errors ? { error: parsed.code, errors: parsed.errors } : { error: parsed.code }, parsed.status);
    }

    const open = await prisma.swarmRun.findFirst({
      where: { parentRunId: id, userId, status: { in: OPEN_SWARM_STATUSES } },
      select: { id: true },
    });
    if (open) return fail({ error: "swarm_already_open", swarmId: open.id }, 409);

    const created = await prisma.swarmRun.create({
      data: {
        userId,
        projectId: run.projectId,
        conversationId: run.conversationId,
        parentRunId: id,
        status: "awaiting_approval",
        goal: parsed.value.goal,
        scopeJson: parsed.value.scopeJson,
        planJson: parsed.value.planJson,
        planRevision: 1,
        // Persisted at creation so the pump reads the approved condition, not a
        // value re-derived from the plan after the fact.
        repeatIf: parsed.value.plan.repeat_if ?? "",
      },
    });

    return NextResponse.json(
      {
        swarm: swarmView(created, [], []),
        declaredNodes: parsed.value.declaredNodes,
        effectiveAgents: parsed.value.effectiveAgents,
        // Upstream's `repeat_if` is prose; only the `<metric> <op> <number>` shape is
        // evaluated by the scheduler. Saying so here lets the approval card warn that
        // this plan will run exactly one round before anyone commits the budget.
        repeatIf: parsed.value.plan.repeat_if ?? "",
        repeatIfEvaluable: parseRepeatCondition(parsed.value.plan.repeat_if ?? "") !== null,
      },
      { status: 201, headers },
    );
  } catch (error) {
    if (error instanceof SettingsHttpError) return fail({ error: error.code }, error.status);
    return fail({ error: "swarm_unavailable" }, 503);
  }
}
