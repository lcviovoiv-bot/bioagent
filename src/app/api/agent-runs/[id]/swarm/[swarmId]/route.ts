import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { swarmView } from "@/lib/agent/swarm/run";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * `GET /api/agent-runs/[id]/swarm/[swarmId]`
 *
 * Status + plan + members + rounds — the equivalent of upstream's `child-tree`.
 * A swarm that exists but belongs to someone else answers 404, not 403: the id
 * space is not enumerable.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string; swarmId: string }> }) {
  const { id, swarmId } = await ctx.params;
  if (!ID.test(id) || !ID.test(swarmId)) {
    return NextResponse.json({ error: "invalid_id" }, { status: 400, headers });
  }
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) {
    userId.headers.set("Cache-Control", headers["Cache-Control"]);
    return userId;
  }

  const swarm = await prisma.swarmRun.findFirst({ where: { id: swarmId, parentRunId: id, userId } });
  if (!swarm) return NextResponse.json({ error: "not_found" }, { status: 404, headers });

  const [members, rounds] = await Promise.all([
    prisma.swarmMember.findMany({
      where: { swarmRunId: swarmId, userId },
      orderBy: [{ round: "asc" }, { nodeName: "asc" }, { ordinal: "asc" }],
    }),
    prisma.swarmRound.findMany({ where: { swarmRunId: swarmId }, orderBy: { index: "asc" } }),
  ]);

  return NextResponse.json({ swarm: swarmView(swarm, members, rounds) }, { headers });
}
