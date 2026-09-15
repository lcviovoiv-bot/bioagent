import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { COMING_SOON, PIPELINES } from "@/lib/pipelines/catalog";

export async function GET(req: Request) {
  const gate = await requireAdmin(req);
  if (gate instanceof NextResponse) return gate;
  const jobs = await prisma.job.findMany({
    include: { bill: true, user: { select: { phone: true, nickname: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const ledgers = await prisma.walletLedger.findMany({ orderBy: { createdAt: "desc" }, take: 40 });
  const invoiceRequests = await prisma.invoiceRequest.findMany({
    include: {
      user: { select: { phone: true, nickname: true, orgName: true } },
      items: true,
    },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return NextResponse.json({
    pipelines: PIPELINES,
    comingSoon: COMING_SOON,
    jobs,
    ledgers,
    invoiceRequests,
    scope: "global",
    admin: gate.admin.username,
  });
}
