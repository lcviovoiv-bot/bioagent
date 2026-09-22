import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";
import { tickWatchdog } from "@/lib/billing/watchdog";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyJobsCreate, proxyJobsList } from "@/lib/control/handlers";
import { localUserIdForRequest } from "@/lib/control/session-user";

export async function GET(req: Request) {
  if (controlProxyEnabled()) {
    const userId = await localUserIdForRequest(req);
    if (!userId) return proxyJobsList(req);
    await tickWatchdog();
    const jobs = await prisma.job.findMany({
      where: { userId },
      include: { bill: true, plan: true },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return NextResponse.json({ jobs });
  }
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

/** Go job create. Flag off keeps the previous surface: this collection is GET-only. */
export async function POST(req: Request) {
  if (!controlProxyEnabled()) {
    return NextResponse.json({ error: "method not allowed" }, { status: 405, headers: { Allow: "GET" } });
  }
  return proxyJobsCreate(req);
}
