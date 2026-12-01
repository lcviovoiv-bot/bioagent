import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { parseTailParam, tailLines } from "@/lib/hpc/results-path";
import { requireOwnedConversation } from "../../../../sessions/_lib/guard";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `GET /api/agent/[id]/background-processes/[processId]/logs?tail=200`
 *
 * Reads real logs for a background process scoped strictly to the owned session:
 *  - `AgentRun`: recent `AgentRunEvent` rows
 *  - linked `Job`: `Job.logTail`
 *  - `SubagentTask`: `resultText` / `traceJson`
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string; processId: string }> },
) {
  const { id, processId } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const url = new URL(req.url);
  const tail = parseTailParam(url.searchParams.get("tail"), 200);

  const run = await prisma.agentRun.findFirst({
    where: { id: processId, userId: owned.userId, conversationId: id },
    select: { id: true, status: true },
  });
  if (run) {
    const events = await prisma.agentRunEvent.findMany({
      where: { runId: run.id },
      orderBy: [{ seq: "desc" }],
      take: tail,
      select: { seq: true, type: true, payloadJson: true, createdAt: true },
    });
    const lines = events
      .reverse()
      .map((event) => `[${event.createdAt.toISOString()}] #${event.seq} ${event.type} ${event.payloadJson}`);
    return NextResponse.json(
      {
        session_id: id,
        process_id: run.id,
        kind: "agent_run",
        status: run.status,
        tail,
        log: lines.join("\n"),
      },
      { headers: NO_STORE },
    );
  }

  const subagent = await prisma.subagentTask.findFirst({
    where: { id: processId, userId: owned.userId, conversationId: id },
    select: { id: true, status: true, resultText: true, traceJson: true },
  });
  if (subagent) {
    const raw = subagent.resultText || (subagent.traceJson !== "[]" ? subagent.traceJson : "");
    return NextResponse.json(
      {
        session_id: id,
        process_id: subagent.id,
        kind: "subagent",
        status: subagent.status,
        tail,
        log: tailLines(raw, tail),
      },
      { headers: NO_STORE },
    );
  }

  const [conversation, linkedRun] = await Promise.all([
    prisma.conversation.findFirst({
      where: { id, userId: owned.userId },
      select: { jobId: true },
    }),
    prisma.agentRun.findFirst({
      where: { userId: owned.userId, conversationId: id, billingJobId: processId },
      select: { id: true },
    }),
  ]);

  if (conversation?.jobId === processId || linkedRun) {
    const job = await prisma.job.findFirst({
      where: { id: processId, userId: owned.userId },
      select: { id: true, status: true, logTail: true },
    });
    if (job) {
      return NextResponse.json(
        {
          session_id: id,
          process_id: job.id,
          kind: "job",
          status: job.status,
          tail,
          log: tailLines(job.logTail, tail),
        },
        { headers: NO_STORE },
      );
    }
  }

  return NextResponse.json({ error: "process_not_found" }, { status: 404, headers: NO_STORE });
}
