import { NextResponse } from "next/server";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyJobSync } from "@/lib/control/handlers";

/**
 * Explicit sync matching Go `POST /v1/jobs/{id}/sync`.
 * With the proxy off, Next still syncs inside `GET /api/jobs/:id`.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!controlProxyEnabled()) {
    return NextResponse.json({ error: "control_proxy_disabled" }, { status: 404 });
  }
  return proxyJobSync(req, (await ctx.params).id);
}
