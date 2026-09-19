import { prisma } from "@/lib/db";
import { COMING_SOON, PIPELINES } from "@/lib/pipelines/catalog";

export async function getOpsOverviewCounts() {
  const [customers, jobs, invoiceRequests, invoicePending, ledgers] = await Promise.all([
    prisma.user.count(),
    prisma.job.count(),
    prisma.invoiceRequest.count(),
    prisma.invoiceRequest.count({ where: { status: "pending" } }),
    prisma.walletLedger.count(),
  ]);

  return {
    customers,
    jobs,
    invoiceRequests,
    invoicePending,
    ledgers,
    pipelines: PIPELINES.length,
    comingSoon: COMING_SOON.length,
  };
}
