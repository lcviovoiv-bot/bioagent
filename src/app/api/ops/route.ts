import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { COMING_SOON, PIPELINES } from "@/lib/pipelines/catalog";

export async function GET() {
  const jobs = await prisma.job.findMany({ include: { bill: true, user: true }, orderBy: { createdAt: "desc" }, take: 50 });
  const ledgers = await prisma.walletLedger.findMany({ orderBy: { createdAt: "desc" }, take: 40 });
  return NextResponse.json({
    pipelines: PIPELINES,
    comingSoon: COMING_SOON,
    jobs,
    ledgers,
  });
}
