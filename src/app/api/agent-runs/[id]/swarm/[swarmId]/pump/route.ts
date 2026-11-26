import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { swarmCaps } from "@/lib/agent/swarm/config";
import { MAX_PUMP_STEPS, pumpSwarm } from "@/lib/agent/swarm/pump";
import { createPrismaSwarmStore } from "@/lib/agent/swarm/prisma-store";
import { publishSwarmReport } from "@/lib/agent/swarm/report-save";
import { swarmRunnerFromEnv } from "@/lib/agent/swarm/runner";
import { swarmDisabledResponse, swarmGateAllows } from "@/lib/agent/swarm/gate";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function fail(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers });
}

/**
 * `POST /api/agent-runs/[id]/swarm/[swarmId]/pump`
 *
 * Advances the run by up to `maxSteps` decisions and returns what happened. The
 * pump is a request, not a daemon: whoever calls it (a UI poll, a worker, a cron
 * tick) is the driver, and two concurrent callers are safe because every state
 * change is a compare-and-set.
 *
 * 503 `runner_unavailable` when `BIOMNI_SUBAGENT_RUNNER` is not `default`. That is
 * the same fail-closed contract the subagent executor already honours: no runner,
 * no claim, no spend, members stay `queued` instead of being stranded in `running`.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string; swarmId: string }> }) {
  const { id, swarmId } = await ctx.params;
  if (!ID.test(id) || !ID.test(swarmId)) return fail({ error: "invalid_id" }, 400);
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }
  try {
    assertSameOrigin(req);
    // pump 是真正花钱的一步；关闭时必须在读 runner 之前就拒绝。
    if (!swarmGateAllows(req)) return swarmDisabledResponse();
    const swarm = await prisma.swarmRun.findFirst({
      where: { id: swarmId, parentRunId: id, userId },
      select: { id: true, status: true },
    });
    if (!swarm) return fail({ error: "not_found" }, 404);
    if (swarm.status !== "running") return fail({ error: "invalid_state", detail: swarm.status }, 409);

    const runner = swarmRunnerFromEnv();
    if (!runner) return fail({ error: "runner_unavailable" }, 503);

    const body = await readJsonObject(req, 2048);
    const raw = body.maxSteps === undefined ? undefined : Number(body.maxSteps);
    const maxSteps = raw === undefined || !Number.isFinite(raw) ? undefined : Math.min(MAX_PUMP_STEPS, Math.max(1, Math.floor(raw)));

    const result = await pumpSwarm(
      { store: createPrismaSwarmStore(), runner, caps: swarmCaps(), saveReport: publishSwarmReport() },
      { swarmId, userId, maxSteps },
    );
    if (!result.ok) return fail(result.detail === undefined ? { error: result.code } : { error: result.code, detail: result.detail }, result.status);
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) return fail({ error: error.code }, error.status);
    return fail({ error: "swarm_unavailable" }, 503);
  }
}
