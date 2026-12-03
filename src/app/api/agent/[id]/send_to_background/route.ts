import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireOwnedConversation } from "../../sessions/_lib/guard";
import { TERMINAL_RUN_STATUSES } from "../../sessions/_lib/cancel";
import { prismaSessionStateStore } from "../../sessions/_lib/session-state";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `POST /api/agent/[id]/send_to_background` (write-only; GET -> 405).
 *
 * Marks an owned session (and its latest active run, if any) as detached in
 * `AgentSessionState.options` so clients can close foreground streaming while
 * tracking progress via `/background-processes`.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const rawRunId = body.run_id ?? body.runId;
  const requestedRunId = typeof rawRunId === "string" && rawRunId.trim() ? rawRunId.trim() : null;

  const activeRun = requestedRunId
    ? await prisma.agentRun.findFirst({
        where: { id: requestedRunId, userId: owned.userId, conversationId: id },
        select: { id: true, status: true },
      })
    : await prisma.agentRun.findFirst({
        where: {
          userId: owned.userId,
          conversationId: id,
          status: { notIn: [...TERMINAL_RUN_STATUSES] },
        },
        orderBy: { createdAt: "desc" },
        select: { id: true, status: true },
      });

  if (requestedRunId && !activeRun) {
    return NextResponse.json({ error: "run_not_found" }, { status: 404, headers: NO_STORE });
  }

  const now = new Date();
  const backgroundedAt = now.toISOString();
  await prismaSessionStateStore().patch(
    id,
    {
      options: {
        background: true,
        backgroundedAt,
        backgroundRunId: activeRun?.id ?? null,
      },
    },
    now,
  );

  return NextResponse.json(
    {
      session_id: id,
      background: true,
      run_id: activeRun?.id ?? null,
      status: activeRun?.status ?? "idle",
      backgrounded_at: backgroundedAt,
    },
    { headers: NO_STORE },
  );
}
