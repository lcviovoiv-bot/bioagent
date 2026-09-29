import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireUserId, unauthorized } from "@/lib/auth";
import { tickWatchdog } from "@/lib/billing/watchdog";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyJobsCreate, proxyJobsList } from "@/lib/control/handlers";
import { localUserIdForRequest } from "@/lib/control/session-user";

export async function GET(req: Request) {
  if (controlProxyEnabled()) {
    // README contract: jobs go to Go unless the caller has LOCAL task records
    // (same per-job pattern as ownedLocalJob in jobs/[id]). The previous check
    // was "does a local user row exist" — a Go-linked phone always created one,
    // so the linked user's Go jobs never appeared and the list came back empty.
    const userId = await localUserIdForRequest(req);
    if (userId) {
      const jobs = await prisma.job.findMany({
        where: { userId },
        include: { bill: true, plan: true },
        orderBy: { createdAt: "desc" },
        take: 30,
      });
      if (jobs.length) {
        await tickWatchdog();
        return NextResponse.json({ jobs });
      }
    }
    return proxyJobsList(req);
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
