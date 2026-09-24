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

/**
 * Pure aggregator behind GET /api/agents/metrics. Kept out of the handler so
 * the metric *definitions* (denominators especially) are snapshot-testable
 * without standing up auth + a live database.
 */
export type AgentMetricsSnapshot = {
  byStatus: { status: string; _count: { _all: number } }[];
  byAdapter: { adapter: string; _count: { _all: number } }[];
  elapsedAgg: {
    _avg: { adapterElapsedSec: number | null };
    _max: { adapterElapsedSec: number | null };
  };
  billsAgg: {
    _count: { _all: number };
    _sum: {
      frozenFen: number | null;
      actualFen: number | null;
      computeFen: number | null;
      tokenFen: number | null;
    };
  };
  completedCount: number;
  verifiedManifestJobs: number;
  recentJobs: { status: string }[];
  /** ExecutionLedger rows grouped by status for phase === "terminal". */
  completionLedger: { status: string; _count: { _all: number } }[];
  recoveryAgg: { _count: { _all: number }; _avg: { durationSec: number | null } };
  deliveryLedger: { status: string; outputManifestJson: string }[];
  generatedAt?: string;
};

export function buildAgentMetrics(snapshot: AgentMetricsSnapshot) {
  const statusCounts = Object.fromEntries(snapshot.byStatus.map((row) => [row.status, row._count._all]));
  const adapterCounts = Object.fromEntries(snapshot.byAdapter.map((row) => [row.adapter, row._count._all]));
  const last24h = snapshot.recentJobs.reduce<Record<string, number>>((acc, row) => {
    acc[row.status] = (acc[row.status] || 0) + 1;
    return acc;
  }, {});
  const total = Object.values(statusCounts).reduce((sum, n) => sum + n, 0);
  const failed = statusCounts["failed"] || 0;
  const terminalCount = snapshot.completionLedger.reduce((sum, row) => sum + row._count._all, 0);
  const terminalFailures = snapshot.completionLedger
    .filter((row) => row.status === "failed" || row.status === "cancelled")
    .reduce((sum, row) => sum + row._count._all, 0);
  const deliveryChecks = snapshot.deliveryLedger.filter((row) => row.status === "completed");
  const completeDeliveries = deliveryChecks.filter((row) => {
    try {
      const value = JSON.parse(row.outputManifestJson) as { checkReport?: { ok?: boolean } };
      return value.checkReport?.ok === true;
    } catch {
      return false;
    }
  }).length;
  return {
    jobs: {
      total,
      byStatus: statusCounts,
      byAdapter: adapterCounts,
      last24h,
      failureRate: total ? Number((failed / total).toFixed(4)) : 0,
      avgAdapterElapsedSec: snapshot.elapsedAgg._avg.adapterElapsedSec ?? null,
      maxAdapterElapsedSec: snapshot.elapsedAgg._max.adapterElapsedSec ?? null,
      completed: snapshot.completedCount,
      falseCompletionRate: terminalCount ? Number((terminalFailures / terminalCount).toFixed(4)) : 0,
      terminalLedgerEntries: terminalCount,
      terminalFailures,
      // Both sides come from the terminal-ledger population so the ratio stays
      // within [0,1]. It previously subtracted ledger failures from the
      // Job-table completed count, mixing two populations and silently clamping
      // through Math.max(0, ...) whenever failures outnumbered completions.
      firstPassRate: terminalCount
        ? Number(((terminalCount - terminalFailures) / terminalCount).toFixed(4))
        : 0,
      manualRecoveryEvents: snapshot.recoveryAgg._count._all,
      avgRecoveryDurationSec: snapshot.recoveryAgg._avg.durationSec ?? null,
    },
    delivery: {
      verifiedManifestAgentJobs: snapshot.verifiedManifestJobs,
      completeDeliveryRate: deliveryChecks.length
        ? Number((completeDeliveries / deliveryChecks.length).toFixed(4))
        : 0,
    },
    billing: {
      bills: snapshot.billsAgg._count._all,
      frozenFen: snapshot.billsAgg._sum.frozenFen ?? 0,
      actualFen: snapshot.billsAgg._sum.actualFen ?? 0,
      computeFen: snapshot.billsAgg._sum.computeFen ?? 0,
      tokenFen: snapshot.billsAgg._sum.tokenFen ?? 0,
    },
    ...(snapshot.generatedAt ? { generatedAt: snapshot.generatedAt } : {}),
  };
}
