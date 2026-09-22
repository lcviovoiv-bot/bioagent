import { NextResponse } from "next/server";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyJobSync, safeJobId } from "@/lib/control/handlers";
import { syncJob } from "@/lib/hpc/jobs";
import { prisma } from "@/lib/db";
import { localUserIdForRequest } from "@/lib/control/session-user";

/**
 * Explicit sync matching Go `POST /v1/jobs/{id}/sync`.
 * With the proxy off, Next still syncs inside `GET /api/jobs/:id`.
 * With the proxy on, a Next adapter job settles its Go freeze here; other ids stay on Go.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!controlProxyEnabled()) {
    return NextResponse.json({ error: "control_proxy_disabled" }, { status: 404 });
  }
  if (!safeJobId(id)) return NextResponse.json({ error: "invalid id" }, { status: 400 });
  const userId = await localUserIdForRequest(req);
  if (userId) {
    const local = await prisma.job.findFirst({ where: { id, userId } });
    if (local) {
      const job = await syncJob(id, { request: req });
      return NextResponse.json({ job, resume: null });
    }
  }
  return proxyJobSync(req, id);
}
