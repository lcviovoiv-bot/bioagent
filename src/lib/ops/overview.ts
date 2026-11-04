import { prisma } from "@/lib/db";
import { COMING_SOON, PIPELINES } from "@/lib/pipelines/catalog";

export async function getOpsOverviewCounts() {
  const [customers, jobs, invoiceRequests, invoicePending, ledgers, feedback, feedbackPending, reviewsPending] =
    await Promise.all([
      prisma.user.count(),
      prisma.job.count(),
      prisma.invoiceRequest.count(),
      prisma.invoiceRequest.count({ where: { status: "pending" } }),
      prisma.walletLedger.count(),
      prisma.feedback.count(),
      prisma.feedback.count({ where: { status: "pending" } }),
      prisma.opsChangeRequest.count({ where: { status: "pending" } }),
    ]);

  return {
    customers,
    jobs,
    invoiceRequests,
    invoicePending,
    ledgers,
    feedback,
    feedbackPending,
    reviewsPending,
    pipelines: PIPELINES.length,
    comingSoon: COMING_SOON.length,
  };
}
