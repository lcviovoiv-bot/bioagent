import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { agentAuthorized, agentTokenConfigured } from "@/lib/hpc/agent-auth";
import { buildAgentMetrics } from "@/lib/hpc/agent-metrics";

/**
 * Ops metrics for the agent channel: queue depth, runtime, failure rate,
 * delivery verification, and billing totals. Agent-token protected; returns
 * aggregates only — never per-user rows.
 */
export async function GET(req: Request) {
  if (!agentTokenConfigured()) {
    return NextResponse.json({ error: "agent channel is not configured" }, { status: 503 });
  }
  if (!agentAuthorized(req)) {
    return NextResponse.json({ error: "agent authentication failed" }, { status: 401 });
  }
  const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [byStatus, byAdapter, elapsedAgg, billsAgg, completedCount, verifiedManifestJobs, recentJobs, completionLedger, recoveryAgg, deliveryLedger] =
    await Promise.all([
      prisma.job.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.job.groupBy({ by: ["adapter"], _count: { _all: true } }),
      prisma.job.aggregate({ _avg: { adapterElapsedSec: true }, _max: { adapterElapsedSec: true } }),
      prisma.taskBill.aggregate({
        _count: { _all: true },
        _sum: { frozenFen: true, actualFen: true, computeFen: true, tokenFen: true },
      }),
      prisma.job.count({ where: { status: "completed" } }),
      prisma.job.count({
        where: { adapter: "hpc-agent", agentArtifactsJson: { contains: '"manifestComplete":true' } },
      }),
      prisma.job.findMany({ where: { createdAt: { gte: dayAgo } }, select: { status: true } }),
      prisma.executionLedger.groupBy({
        by: ["status"],
        where: { phase: "terminal" },
        _count: { _all: true },
      }),
      prisma.recoveryEvent.aggregate({
        _count: { _all: true },
        _avg: { durationSec: true },
        where: { createdAt: { gte: dayAgo } },
      }),
      prisma.executionLedger.findMany({
        where: { phase: "terminal" },
        select: { status: true, outputManifestJson: true },
        take: 10000,
        orderBy: { createdAt: "desc" },
      }),
    ]);

  return NextResponse.json(
    buildAgentMetrics({
      byStatus,
      byAdapter,
      elapsedAgg,
      billsAgg,
      completedCount,
      verifiedManifestJobs,
      recentJobs,
      completionLedger,
      recoveryAgg,
      deliveryLedger,
      generatedAt: new Date().toISOString(),
    }),
  );
}
