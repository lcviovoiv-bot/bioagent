import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { attachSessionCookie, createUserSession, normalizePhone, publicUser, verifyPassword } from "@/lib/auth";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyAuthLogin } from "@/lib/control/handlers";
import { SmsError, consumeSmsCode, smsRequired } from "@/lib/sms";

/** Two mutually exclusive sign-in paths offered by the login page. */
type LoginMode = "password" | "sms";

function parseMode(raw: unknown): LoginMode {
  return raw === "sms" ? "sms" : "password";
}

export async function POST(req: Request) {
  if (controlProxyEnabled()) return proxyAuthLogin(req);
  // Malformed client payloads fall back to an empty object so the route
  // answers JSON (bad request) instead of an unhandled parse error.
  const body = (await req.json().catch(() => ({}))) as {
    phone?: string;
    password?: string;
    smsCode?: string;
    mode?: string;
  };
  const mode = parseMode(body.mode);
  const phone = normalizePhone(body.phone || "");

  const user = await prisma.user.findFirst({ where: { phone } });
  if (!user) {
    // Deliberately vague: do not reveal whether the phone is registered.
    return NextResponse.json({ error: "手机号或密码错误" }, { status: 401 });
  }

  if (mode === "password") {
    // Password sign-in is phone + password only. An SMS code is not a second
    // factor here; register, password reset, and SMS-mode login keep theirs.
    if (!verifyPassword(body.password || "", user.passwordHash)) {
      return NextResponse.json({ error: "手机号或密码错误" }, { status: 401 });
    }
  } else if (smsRequired("login", phone)) {
    // SMS sign-in uses the code as its only credential. Skipped for the
    // sandbox demo account and when SMS_REQUIRED=0, matching the other
    // login-purpose callers.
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
