/**
 * Pure aggregator behind GET /api/agents/metrics. Kept out of the route module
 * so Next.js typecheck only sees the GET handler, and so the metric
 * definitions (denominators especially) stay snapshot-testable without
 * standing up auth + a live database.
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
