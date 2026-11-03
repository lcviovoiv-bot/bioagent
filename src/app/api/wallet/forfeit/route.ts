import { NextResponse } from "next/server";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyWalletForfeit } from "@/lib/control/handlers";

/**
 * Explicit forfeit. `DELETE /api/jobs/:id` already cancels and forfeits via Go.
 * This route forfeits a running bill without that job transition.
 */
export async function POST(req: Request) {
  if (!controlProxyEnabled()) {
    return NextResponse.json({ error: "control_proxy_disabled" }, { status: 404 });
  }
  return proxyWalletForfeit(req);
}
