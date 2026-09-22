import { NextResponse } from "next/server";
import { clearSessionCookies, parseCookies, revokeUserSessionToken, SESSION_COOKIE } from "@/lib/auth";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyAuthLogout } from "@/lib/control/handlers";

export async function POST(req: Request) {
  if (controlProxyEnabled()) return proxyAuthLogout(req);
  const token = parseCookies(req)[SESSION_COOKIE] || "";
  await revokeUserSessionToken(token);
  const res = NextResponse.json({ ok: true });
  clearSessionCookies(res);
  return res;
}
