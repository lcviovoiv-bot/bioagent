import { NextResponse } from "next/server";
import { OPS_COOKIE, clearOpsCookie, parseCookies, revokeAdminSessionToken } from "@/lib/auth";

export async function POST(req: Request) {
  const token = parseCookies(req)[OPS_COOKIE] || "";
  await revokeAdminSessionToken(token);
  const res = NextResponse.json({ ok: true });
  clearOpsCookie(res);
  return res;
}
