import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { assertSameOrigin, readJsonObject, SettingsHttpError } from "@/lib/settings/http";
import { swarmCaps } from "@/lib/agent/swarm/config";
import { readApprove } from "@/lib/agent/swarm/run";
import { swarmDisabledResponse, swarmGateAllows } from "@/lib/agent/swarm/gate";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

function fail(body: unknown, status: number) {
  return NextResponse.json(body, { status, headers });
}

/**
 * `POST /api/agent-runs/[id]/swarm/[swarmId]/approve`
 *
 * The one and only confirmation in the swarm path. Approving commits cost (agents,
 * concurrency, rounds); it does not certify the science.
 *
 * No members are created here — dispatch is S2. What this does commit is the
 * ledger: the run flips to `running`, round 1 opens, and `maxAgents` stops being a
 * suggestion.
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
    // 批准就是成本承诺；开关关闭时连承诺入口都不接受。
    if (!swarmGateAllows(req)) return swarmDisabledResponse();
    const swarm = await prisma.swarmRun.findFirst({
      where: { id: swarmId, parentRunId: id, userId },
      select: { id: true, status: true, planRevision: true, planJson: true },
    });
    if (!swarm) return fail({ error: "not_found" }, 404);

    const body = await readJsonObject(req, 4096);
    const caps = swarmCaps();
    const parsed = readApprove(body, swarm, caps);
    if (!parsed.ok) {
      return fail(parsed.detail === undefined ? { error: parsed.code } : { error: parsed.code, detail: parsed.detail }, parsed.status);
    }

    // CAS on (status, planRevision): two approvals racing, or an approval against a
    // plan that was re-written while the card was on screen, must not both win.
    //
    // The ledger row is only written by the caller that won the CAS, which is why
    // this is an interactive transaction rather than `$transaction([update, create])`:
    // in the array form both statements always run, so a racing or retried approval
    // inserted a second round 1, tripped `@@unique(swarmRunId, index)`, and the whole
    // transaction rolled back into the catch below — a plain "someone else already
    // approved this" surfaced as `503 swarm_unavailable`, which reads like an outage
    // and invites the user to retry the thing that cannot succeed.
    const won = await prisma.$transaction(async (tx) => {
      const updated = await tx.swarmRun.updateMany({
        where: { id: swarmId, userId, status: "awaiting_approval", planRevision: parsed.value.planRevision },
        data: {
          status: "running",
          approvedAt: new Date(),
          startedAt: new Date(),
          maxAgents: parsed.value.maxAgents,
          concurrency: parsed.value.concurrency,
          maxRounds: parsed.value.maxRounds,
          round: 1,
        },
      });
      if (updated.count === 0) return false;
      // A round 1 left behind by an earlier attempt that died between the two
      // writes is reused: the run needs one open first round, not a duplicate.
      const existing = await tx.swarmRound.findFirst({
        where: { swarmRunId: swarmId, index: 1 },
        select: { id: true },
      });
      if (!existing) {
        await tx.swarmRound.create({ data: { swarmRunId: swarmId, index: 1, status: "open" } });
      }
      return true;
    });

    if (!won) {
      const now = await prisma.swarmRun.findFirst({ where: { id: swarmId, userId }, select: { status: true } });
      return fail({ error: now?.status === "awaiting_approval" ? "plan_revision_stale" : "invalid_state" }, 409);
    }

    const approved = await prisma.swarmRun.findFirst({ where: { id: swarmId, userId } });
    if (!approved) return fail({ error: "not_found" }, 404);
    return NextResponse.json(
      {
        swarm: {
          id: approved.id,
          status: approved.status,
          maxAgents: approved.maxAgents,
          concurrency: approved.concurrency,
          maxRounds: approved.maxRounds,
          round: approved.round,
          approvedAt: approved.approvedAt ? approved.approvedAt.toISOString() : null,
        },
      },
      { headers },
    );
  } catch (error) {
    if (error instanceof SettingsHttpError) return fail({ error: error.code }, error.status);
    return fail({ error: "swarm_unavailable" }, 503);
  }
}
