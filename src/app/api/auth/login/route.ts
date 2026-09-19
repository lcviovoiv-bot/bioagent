import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { attachSessionCookie, createUserSession, normalizePhone, publicUser, verifyPassword } from "@/lib/auth";
import { SmsError, consumeSmsCode, smsRequired } from "@/lib/sms";

export async function POST(req: Request) {
  // Malformed client payloads fall back to an empty object so the route
  // answers JSON (bad request) instead of an unhandled parse error.
  const body = (await req.json().catch(() => ({}))) as { phone?: string; password?: string; smsCode?: string };
  const phone = normalizePhone(body.phone || "");
  const user = await prisma.user.findFirst({ where: { phone } });
  if (!user || !verifyPassword(body.password || "", user.passwordHash)) {
    return NextResponse.json({ error: "手机号或密码错误" }, { status: 401 });
  }
  if (smsRequired("login", phone)) {
    try {
      await consumeSmsCode({ phone, purpose: "login", code: body.smsCode || "" });
    } catch (e) {
      if (e instanceof SmsError) {
        return NextResponse.json({ error: e.message }, { status: e.status });
      }
      throw e;
    }
  }
  const token = await createUserSession(user.id);
  const res = NextResponse.json({ user: publicUser(user), token });
  attachSessionCookie(res, token);
  return res;
}
