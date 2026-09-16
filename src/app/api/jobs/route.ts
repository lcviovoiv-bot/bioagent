import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";
import { tickWatchdog } from "@/lib/billing/watchdog";

export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  await tickWatchdog();
  const jobs = await prisma.job.findMany({
    where: { userId },
    include: { bill: true, plan: true },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  return NextResponse.json({ jobs });
}
