import { NextResponse } from "next/server";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyWalletSettle } from "@/lib/control/handlers";

/**
 * Explicit settle. With the proxy on, job terminal settle still happens inside
 * Go `POST /v1/jobs/:id/sync` (and the mock worker). This route is the direct
 * bill settle for a frozen job id.
 */
export async function POST(req: Request) {
  if (!controlProxyEnabled()) {
    return NextResponse.json({ error: "control_proxy_disabled" }, { status: 404 });
  }
  return proxyWalletSettle(req);
}
