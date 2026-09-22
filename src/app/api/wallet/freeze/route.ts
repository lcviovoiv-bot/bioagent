import { NextResponse } from "next/server";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyWalletFreeze } from "@/lib/control/handlers";

/** Explicit freeze. Flag off keeps billing inside Prisma plan confirm. */
export async function POST(req: Request) {
  if (!controlProxyEnabled()) {
    return NextResponse.json({ error: "control_proxy_disabled" }, { status: 404 });
  }
  return proxyWalletFreeze(req);
}
