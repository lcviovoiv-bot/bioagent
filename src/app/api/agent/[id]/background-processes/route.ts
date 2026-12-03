import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireOwnedConversation } from "../../sessions/_lib/guard";
import { TERMINAL_RUN_STATUSES } from "../../sessions/_lib/cancel";
import { prismaSessionStateStore } from "../../sessions/_lib/session-state";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;
const TERMINAL_RUNS = new Set<string>(TERMINAL_RUN_STATUSES);
const TERMINAL_SUBAGENTS = new Set(["done", "error", "cancelled"]);
const TERMINAL_JOBS = new Set(["completed", "failed", "paused_forfeit", "cancelled"]);

/**
 * `GET /api/agent/[id]/background-processes`
 *
 * Lists real background processes belonging to an owned agent session:
 * detached/active `AgentRun` rows, delegated `SubagentTask` rows, and any
 * linked `Job` rows (via `Conversation.jobId` or `AgentRun.billingJobId`).
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const [conversation, runs, subagents, state] = await Promise.all([
    prisma.conversation.findFirst({
      where: { id, userId: owned.userId },
      select: { jobId: true },
    }),
    prisma.agentRun.findMany({
      where: { userId: owned.userId, conversationId: id },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
      select: {
        id: true,
        status: true,
        billingJobId: true,
        cancelRequestedAt: true,
        errorCode: true,
        createdAt: true,
        startedAt: true,
        endedAt: true,
      },
    }),
    prisma.subagentTask.findMany({
      where: { userId: owned.userId, conversationId: id },
      orderBy: [{ createdAt: "desc" }],
      take: 100,
      select: {
        id: true,
        name: true,
        role: true,
        status: true,
        errorCode: true,
        createdAt: true,
        startedAt: true,
        finishedAt: true,
      },
    }),
    prismaSessionStateStore().get(id),
  ]);

  const jobIds = [
    ...new Set(
      [conversation?.jobId, ...runs.map((run) => run.billingJobId)].filter(
        (value): value is string => typeof value === "string" && value.length > 0,
      ),
    ),
  ];

  const jobs = jobIds.length
    ? await prisma.job.findMany({
        where: { id: { in: jobIds }, userId: owned.userId },
        orderBy: [{ createdAt: "desc" }],
        select: {
          id: true,
          pipelineId: true,
          adapter: true,
          status: true,
          error: true,
          createdAt: true,
          startedAt: true,
          endedAt: true,
        },
      })
    : [];

  const backgroundedRunId =
    typeof state?.options?.backgroundRunId === "string" ? state.options.backgroundRunId : null;
  const sessionBackgrounded = state?.options?.background === true;

  const processes = [
    ...runs.map((run) => ({
      id: run.id,
      kind: "agent_run" as const,
      name: `run:${run.id}`,
      status: run.status,
      active: !TERMINAL_RUNS.has(run.status),
      background: sessionBackgrounded && (backgroundedRunId === null || backgroundedRunId === run.id),
      cancel_requested_at: run.cancelRequestedAt ? run.cancelRequestedAt.toISOString() : null,
      error: run.errorCode ?? null,
      created_at: run.createdAt.toISOString(),
      started_at: run.startedAt ? run.startedAt.toISOString() : null,
      ended_at: run.endedAt ? run.endedAt.toISOString() : null,
    })),
    ...jobs.map((job) => ({
      id: job.id,
      kind: "job" as const,
      name: job.pipelineId || `job:${job.id}`,
      status: job.status,
      active: !TERMINAL_JOBS.has(job.status),
      background: true,
      adapter: job.adapter,
      error: job.error || null,
      created_at: job.createdAt.toISOString(),
      started_at: job.startedAt ? job.startedAt.toISOString() : null,
      ended_at: job.endedAt ? job.endedAt.toISOString() : null,
    })),
    ...subagents.map((task) => ({
      id: task.id,
      kind: "subagent" as const,
      name: task.name,
      role: task.role,
      status: task.status,
      active: !TERMINAL_SUBAGENTS.has(task.status),
      background: true,
      error: task.errorCode || null,
      created_at: task.createdAt.toISOString(),
      started_at: task.startedAt ? task.startedAt.toISOString() : null,
      ended_at: task.finishedAt ? task.finishedAt.toISOString() : null,
    })),
  ];

  return NextResponse.json(
    {
      session_id: id,
      background: sessionBackgrounded,
      active_count: processes.filter((item) => item.active).length,
      processes,
    },
    { headers: NO_STORE },
  );
}
