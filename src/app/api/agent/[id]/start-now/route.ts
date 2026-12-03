import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireOwnedConversation } from "../../sessions/_lib/guard";
import { prismaSessionStateStore } from "../../sessions/_lib/session-state";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

/**
 * `POST /api/agent/[id]/start-now` (write-only; GET -> 405).
 *
 * Requests immediate dispatch priority for queued runs/jobs in an owned
 * session without bypassing entitlement or billing checks. Fails closed with
 * 409 when the session has no queued work.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const owned = await requireOwnedConversation(req, id);
  if (owned instanceof NextResponse) return owned;

  const [conversation, queuedRuns] = await Promise.all([
    prisma.conversation.findFirst({
      where: { id, userId: owned.userId },
      select: { jobId: true },
    }),
    prisma.agentRun.findMany({
      where: { userId: owned.userId, conversationId: id, status: "queued" },
      orderBy: { createdAt: "asc" },
      select: { id: true, status: true, billingJobId: true },
    }),
  ]);

  const candidateJobIds = [
    ...new Set(
      [conversation?.jobId, ...queuedRuns.map((run) => run.billingJobId)].filter(
        (value): value is string => typeof value === "string" && value.length > 0,
      ),
    ),
  ];

  const queuedJobs = candidateJobIds.length
    ? await prisma.job.findMany({
        where: { id: { in: candidateJobIds }, userId: owned.userId, status: "queued" },
        select: { id: true, status: true },
      })
    : [];

  if (queuedRuns.length === 0 && queuedJobs.length === 0) {
    return NextResponse.json({ error: "no_queued_run" }, { status: 409, headers: NO_STORE });
  }

  const now = new Date();
  const requestedAt = now.toISOString();

  for (const job of queuedJobs) {
    await prisma.jobPriority.upsert({
      where: { jobId: job.id },
      create: { jobId: job.id, userId: owned.userId, priority: 5 },
      update: { priority: 5 },
    });
  }

  await prismaSessionStateStore().patch(
    id,
    {
      options: {
        startNowRequestedAt: requestedAt,
      },
    },
    now,
  );

  return NextResponse.json(
    {
      session_id: id,
      requested_at: requestedAt,
      queued_run_ids: queuedRuns.map((run) => run.id),
      prioritized_job_ids: queuedJobs.map((job) => job.id),
    },
    { status: 202, headers: NO_STORE },
  );
}
