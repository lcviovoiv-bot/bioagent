import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { resolveUserId } from "@/lib/auth";
import { tickWatchdog } from "@/lib/billing/watchdog";

export async function GET(req: Request) {
  const userId = (await resolveUserId(req))!;
  await tickWatchdog();
  const jobs = await prisma.job.findMany({
    where: { userId },
    include: { bill: true, plan: true },
    orderBy: { createdAt: "desc" },
    take: 30,
  });
  return NextResponse.json({ jobs });
}
