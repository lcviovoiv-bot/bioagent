import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, SettingsHttpError } from "@/lib/settings/http";
import { createPrismaSwarmStore } from "@/lib/agent/swarm/prisma-store";
import { createPrismaArtifactPort, synthesizeSwarm } from "@/lib/agent/swarm/synthesize";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function fail(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers });
}

/**
 * `POST /api/agent-runs/[id]/swarm/[swarmId]/synthesize`
 *
 * Turns a run the pump parked in `synthesizing` into `done` with a markdown
 * report. No model is called, so there is no `runner_unavailable` path: the
 * report is a mechanical summary of the round ledger.
 *
 * The state machine is enforced in `synthesizeSwarm`, not here, so every caller
 * gets the same answers: `summaryFileId` already set -> 200 with that id (retry is
 * free); `done` without a report, `running`, `planning`, `awaiting_approval` -> 409
 * with `already_synthesized` / `not_synthesizing`. Reporting on a run that has not
 * finished its rounds would be inventing a result, so it is refused rather than
 * rendered from partial data.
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
      select: { id: true },
    });
    if (!swarm) return fail({ error: "not_found" }, 404);

    const result = await synthesizeSwarm(
      { store: createPrismaSwarmStore(), artifacts: createPrismaArtifactPort() },
      { swarmId, userId },
    );
    if (!result.ok) {
      return fail(result.detail === undefined ? { error: result.code } : { error: result.code, detail: result.detail }, result.status);
    }
    return NextResponse.json(result, { headers });
  } catch (error) {
    if (error instanceof SettingsHttpError) return fail({ error: error.code }, error.status);
    return fail({ error: "swarm_unavailable" }, 503);
  }
}
