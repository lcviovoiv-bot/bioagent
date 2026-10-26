import { NextResponse } from "next/server";
import { clearSessionCookies, readUserSessionToken, revokeUserSessionToken } from "@/lib/auth";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyAuthLogout } from "@/lib/control/handlers";

export async function POST(req: Request) {
  if (controlProxyEnabled()) return proxyAuthLogout(req);
  const token = readUserSessionToken(req);
  await revokeUserSessionToken(token);
  const res = NextResponse.json({ ok: true });
  clearSessionCookies(res);
  return res;
}
