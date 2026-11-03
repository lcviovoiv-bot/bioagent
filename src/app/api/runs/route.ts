import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";
import { mergeRuns, summarizeRuns } from "@/lib/runs/unified";

/**
 * Read-only aggregation over the two execution surfaces.
 *
 * This is the first slice of the `/api/runs` convergence described in
 * `docs/backend/AUDIT-20261103.md`: the legacy `/api/jobs` and
 * `/api/agent-runs` collections stay untouched, and this endpoint exposes one
 * ordered list plus counters so a caller does not have to merge them itself.
 *
 * It never writes, never triggers the watchdog and never touches billing, so
 * adding it cannot change the behaviour of the existing routes.
 */

const DEFAULT_TAKE = 30;
const MAX_TAKE = 100;

function parseTake(value: string | null): number {
  const parsed = Number(value ?? DEFAULT_TAKE);
  if (!Number.isFinite(parsed)) return DEFAULT_TAKE;
  return Math.min(Math.max(Math.trunc(parsed), 1), MAX_TAKE);
}

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();

  const url = new URL(req.url);
  const take = parseTake(url.searchParams.get("take"));
  const projectId = url.searchParams.get("projectId");
  const where = projectId ? { userId, projectId } : { userId };

  const [jobs, agentRuns] = await Promise.all([
    prisma.job.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        userId: true,
        projectId: true,
        planId: true,
        pipelineId: true,
        adapter: true,
        status: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.agentRun.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        userId: true,
        projectId: true,
        planId: true,
        status: true,
        engineVersion: true,
        billingJobId: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
  ]);

  const runs = mergeRuns(jobs, agentRuns).slice(0, take);
  const summary = summarizeRuns(runs);

  return NextResponse.json({
    runs: runs.map((run) => ({
      ...run,
      createdAt: run.createdAt.toISOString(),
      updatedAt: run.updatedAt.toISOString(),
    })),
    summary: {
      total: summary.total,
      byStatus: summary.byStatus,
      byKind: summary.byKind,
      oldestActive: summary.oldestActive
        ? {
            ...summary.oldestActive,
            createdAt: summary.oldestActive.createdAt.toISOString(),
            updatedAt: summary.oldestActive.updatedAt.toISOString(),
          }
        : null,
    },
    take,
  });
}
