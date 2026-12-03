import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireOwnedConversation } from "../../../sessions/_lib/guard";
import {
  cancelConversationRuns,
  NOT_STARTED_RUN_STATUSES,
  TERMINAL_RUN_STATUSES,
} from "../../../sessions/_lib/cancel";
import { prismaSessionStateStore } from "../../../sessions/_lib/session-state";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `POST /api/agent/[id]/detached-runs/cancel` (write-only; GET -> 405).
 *
 * Cancels detached / background runs for an owned session by delegating to
 * `cancelConversationRuns` (or cancelling a single named `run_id` scoped to the
 * session) and marking any open `SubagentTask` rows as cancelled.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const mode = body.force === true ? "force" : "cooperative";
  const rawRunId = body.run_id ?? body.runId;
  const targetRunId = typeof rawRunId === "string" && rawRunId.trim() ? rawRunId.trim() : null;
  const now = new Date();

  if (targetRunId) {
    const run = await prisma.agentRun.findFirst({
      where: { id: targetRunId, userId: owned.userId, conversationId: id },
      select: { id: true, status: true },
    });
    if (!run) {
      return NextResponse.json({ error: "run_not_found" }, { status: 404, headers: NO_STORE });
    }
    const terminal = new Set<string>(TERMINAL_RUN_STATUSES);
    const notStarted = new Set<string>(NOT_STARTED_RUN_STATUSES);
    const requested: string[] = [];
    const forced: string[] = [];
    const skipped: string[] = [];

    if (terminal.has(run.status)) {
      skipped.push(run.id);
    } else if (mode === "force" && notStarted.has(run.status)) {
      await prisma.agentRun.updateMany({
        where: { id: run.id, userId: owned.userId, status: { in: [...NOT_STARTED_RUN_STATUSES] } },
        data: { status: "cancelled", cancelRequestedAt: now, endedAt: now },
      });
      forced.push(run.id);
    } else {
      await prisma.agentRun.updateMany({
        where: { id: run.id, userId: owned.userId, status: { notIn: [...TERMINAL_RUN_STATUSES] } },
        data: { status: "cancelling", cancelRequestedAt: now },
      });
      requested.push(run.id);
    }

    const cancelledSubagents = await prisma.subagentTask.updateMany({
      where: {
        userId: owned.userId,
        conversationId: id,
        parentRunId: run.id,
        status: { in: ["queued", "running"] },
      },
      data: { status: "cancelled", finishedAt: now },
    });

    return NextResponse.json(
      {
        session_id: id,
        mode,
        requested,
        forced,
        skipped,
        cancelled_subagents: cancelledSubagents.count,
      },
      { status: 202, headers: NO_STORE },
    );
  }

  const outcome = await cancelConversationRuns({
    userId: owned.userId,
    conversationId: id,
    mode,
    now,
  });

  const cancelledSubagents = await prisma.subagentTask.updateMany({
    where: {
      userId: owned.userId,
      conversationId: id,
      status: { in: ["queued", "running"] },
    },
    data: { status: "cancelled", finishedAt: now },
  });

  if (outcome.requested.length === 0) {
    await prismaSessionStateStore().patch(
      id,
      { options: { background: false, backgroundRunId: null } },
      now,
    );
  }

  return NextResponse.json(
    {
      session_id: id,
      ...outcome,
      cancelled_subagents: cancelledSubagents.count,
    },
    { status: 202, headers: NO_STORE },
  );
}
