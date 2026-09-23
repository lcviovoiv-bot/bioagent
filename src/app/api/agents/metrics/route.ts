import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { agentAuthorized, agentTokenConfigured } from "@/lib/hpc/agent-auth";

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

  const statusCounts = Object.fromEntries(byStatus.map((row) => [row.status, row._count._all]));
  const adapterCounts = Object.fromEntries(byAdapter.map((row) => [row.adapter, row._count._all]));
  const last24h = recentJobs.reduce<Record<string, number>>((acc, row) => {
    acc[row.status] = (acc[row.status] || 0) + 1;
    return acc;
  }, {});
  const total = Object.values(statusCounts).reduce((sum, n) => sum + n, 0);
  const failed = statusCounts["failed"] || 0;
  const terminalCount = completionLedger.reduce((sum, row) => sum + row._count._all, 0);
  const terminalFailures = completionLedger
    .filter((row) => row.status === "failed" || row.status === "cancelled")
    .reduce((sum, row) => sum + row._count._all, 0);
  const deliveryChecks = deliveryLedger.filter((row) => row.status === "completed");
  const completeDeliveries = deliveryChecks.filter((row) => {
    try {
      const value = JSON.parse(row.outputManifestJson) as { checkReport?: { ok?: boolean } };
      return value.checkReport?.ok === true;
    } catch {
      return false;
    }
  }).length;
  return NextResponse.json({
    jobs: {
      total,
      byStatus: statusCounts,
      byAdapter: adapterCounts,
      last24h,
      failureRate: total ? Number((failed / total).toFixed(4)) : 0,
      avgAdapterElapsedSec: elapsedAgg._avg.adapterElapsedSec ?? null,
      maxAdapterElapsedSec: elapsedAgg._max.adapterElapsedSec ?? null,
      completed: completedCount,
      falseCompletionRate: terminalCount ? Number((terminalFailures / terminalCount).toFixed(4)) : 0,
      terminalLedgerEntries: terminalCount,
      terminalFailures,
      firstPassRate: completedCount ? Number((Math.max(0, completedCount - terminalFailures) / completedCount).toFixed(4)) : 0,
      manualRecoveryEvents: recoveryAgg._count._all,
      avgRecoveryDurationSec: recoveryAgg._avg.durationSec ?? null,
    },
    delivery: {
      verifiedManifestAgentJobs: verifiedManifestJobs,
      completeDeliveryRate: deliveryChecks.length ? Number((completeDeliveries / deliveryChecks.length).toFixed(4)) : 0,
    },
    billing: {
      bills: billsAgg._count._all,
      frozenFen: billsAgg._sum.frozenFen ?? 0,
      actualFen: billsAgg._sum.actualFen ?? 0,
      computeFen: billsAgg._sum.computeFen ?? 0,
      tokenFen: billsAgg._sum.tokenFen ?? 0,
    },
    generatedAt: new Date().toISOString(),
  });
}
