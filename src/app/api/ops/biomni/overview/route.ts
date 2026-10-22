import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const gate = await requireSuperAdmin(req);
  if (gate instanceof NextResponse) return gate;

  try {
    const [users, jobs, jobStatuses, invoices, invoicePending, ledgers, feedback, feedbackPending, organizations, organizationMembers, reservations, recentJobs] = await Promise.all([
      prisma.user.count(),
      prisma.job.count(),
      prisma.job.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.invoiceRequest.count(),
      prisma.invoiceRequest.count({ where: { status: "pending" } }),
      prisma.walletLedger.count(),
      prisma.feedback.count(),
      prisma.feedback.count({ where: { status: "pending" } }),
      prisma.organization.count(),
      prisma.organizationMember.count({ where: { status: "active" } }),
      prisma.organizationUsageReservation.groupBy({ by: ["status"], _count: { _all: true } }),
      prisma.job.findMany({
        orderBy: { createdAt: "desc" },
        take: 5,
        select: { id: true, status: true, pipelineId: true, adapter: true, createdAt: true, updatedAt: true },
      }),
    ]);
    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      scope: "platform",
      metrics: {
        users: { value: users, source: "User.count", status: "available" },
        jobs: { value: jobs, source: "Job.count", status: "available" },
        jobsByStatus: { value: Object.fromEntries(jobStatuses.map((row) => [row.status, row._count._all])), source: "Job.groupBy(status)", status: "available" },
        invoices: { value: invoices, pending: invoicePending, source: "InvoiceRequest.count", status: "available" },
        walletLedgerEntries: { value: ledgers, source: "WalletLedger.count", status: "available" },
        feedback: { value: feedback, pending: feedbackPending, source: "Feedback.count", status: "available" },
        organizations: { value: organizations, source: "Organization.count", status: "available" },
        organizationMembers: { value: organizationMembers, source: "OrganizationMember.count(status=active)", status: "available" },
        usageReservationsByStatus: { value: Object.fromEntries(reservations.map((row) => [row.status, row._count._all])), source: "OrganizationUsageReservation.groupBy(status)", status: "available" },
        llmCalls: { value: null, source: null, status: "unavailable", reason: "模型调用事件未持久化" },
        tokens: { value: null, source: null, status: "unavailable", reason: "token用量事件未持久化" },
        settledCostFen: { value: null, source: null, status: "unavailable", reason: "当前无按模型关联的结算成本读模型" },
      },
      recentJobs,
      admin: gate.admin.username,
    });
  } catch {
    return NextResponse.json({ error: "biomni_overview_unavailable" }, { status: 503 });
  }
}
