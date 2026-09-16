import { NextResponse } from "next/server";
import { clearSessionCookies, parseCookies, revokeUserSessionToken, SESSION_COOKIE } from "@/lib/auth";

export async function POST(req: Request) {
  const token = parseCookies(req)[SESSION_COOKIE] || "";
  await revokeUserSessionToken(token);
  const res = NextResponse.json({ ok: true });
  clearSessionCookies(res);
  return res;
}
