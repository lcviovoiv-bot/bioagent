import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { swarmCaps } from "@/lib/agent/swarm/config";
import { MAX_PUMP_STEPS, pumpSwarm } from "@/lib/agent/swarm/pump";
import { createPrismaSwarmStore } from "@/lib/agent/swarm/prisma-store";
import { swarmRunnerFromEnv } from "@/lib/agent/swarm/runner";
import { createPrismaArtifactPort, synthesizeSwarm } from "@/lib/agent/swarm/synthesize";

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
 * When the last round closes, this same request writes the report (`synthesis`
 * below), so an approved run reaches `done` without a follow-up call. A run left
 * in `synthesizing` (report storage failed) may be pumped again: that request has
 * no scheduling to do and retries the report, which is idempotent on
 * `summaryFileId`. Only `running` needs a runner, hence the status-conditional
 * `runner_unavailable`.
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
    const swarm = await prisma.swarmRun.findFirst({
      where: { id: swarmId, parentRunId: id, userId },
      select: { id: true, status: true },
    });
    if (!swarm) return fail({ error: "not_found" }, 404);
    // `synthesizing` is pumpable on purpose: it is how a report that failed to
    // land gets retried. Scheduling itself halts immediately for that status.
    if (swarm.status !== "running" && swarm.status !== "synthesizing") {
      return fail({ error: "invalid_state", detail: swarm.status }, 409);
    }

    // Only a running swarm can claim and spend. A synthesizing one only writes a
    // report, so it must not be blocked by a missing model runner.
    const runner = swarm.status === "running" ? swarmRunnerFromEnv() : null;
    if (swarm.status === "running" && !runner) return fail({ error: "runner_unavailable" }, 503);

    const body = await readJsonObject(req, 2048);
    const raw = body.maxSteps === undefined ? undefined : Number(body.maxSteps);
    const maxSteps = raw === undefined || !Number.isFinite(raw) ? undefined : Math.min(MAX_PUMP_STEPS, Math.max(1, Math.floor(raw)));

    const store = createPrismaSwarmStore();
    const artifacts = createPrismaArtifactPort();
    const result = await pumpSwarm(
      {
        store,
        runner,
        caps: swarmCaps(),
        // The report is written by the same request that closes the last round, so
        // a finished run never waits for a follow-up POST. Always injected here:
        // omitting it is the test-only path.
        synthesis: {
          async run({ swarmId: target, userId: owner }) {
            const outcome = await synthesizeSwarm({ store, artifacts }, { swarmId: target, userId: owner });
            return outcome.ok
              ? { ok: true, artifactId: outcome.artifactId, reused: outcome.reused }
              : { ok: false, code: outcome.code };
          },
        },
      },
      { swarmId, userId, maxSteps },
    );
    if (!result.ok) return fail(result.detail === undefined ? { error: result.code } : { error: result.code, detail: result.detail }, result.status);
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) return fail({ error: error.code }, error.status);
    return fail({ error: "swarm_unavailable" }, 503);
  }
}
