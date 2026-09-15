import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { isOpsAdmin, requireUserId, unauthorized } from "@/lib/auth";
import { COMING_SOON, PIPELINES } from "@/lib/pipelines/catalog";

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const admin = await isOpsAdmin(req);
  const jobWhere = admin ? {} : { userId };
  const ledgerWhere = admin ? {} : { userId };
  const jobs = await prisma.job.findMany({
    where: jobWhere,
    include: { bill: true, user: { select: { phone: true, nickname: true } } },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const ledgers = await prisma.walletLedger.findMany({
    where: ledgerWhere,
    orderBy: { createdAt: "desc" },
    take: 40,
  });
  return NextResponse.json({
    pipelines: PIPELINES,
    comingSoon: COMING_SOON,
    jobs,
    ledgers,
    scope: admin ? "global" : "self",
  });
}
