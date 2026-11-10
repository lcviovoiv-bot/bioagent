import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  attachSessionCookie,
  createUserSession,
  DEMO_USER_ID,
  demoCredentialsAllowed,
  isValidPhone,
  normalizePhone,
  productionReservedPhone,
  publicUser,
  reservedDemoPhone,
  verifyPassword,
} from "@/lib/auth";
import { newId } from "@/lib/ids";
import { controlProxyEnabled } from "@/lib/control/config";
import { proxyAuthLogin } from "@/lib/control/handlers";
import { SmsError, consumeSmsCode } from "@/lib/sms";

/** Two mutually exclusive sign-in paths offered by the login page. */
type LoginMode = "password" | "sms";

function parseMode(raw: unknown): LoginMode {
  return raw === "sms" ? "sms" : "password";
}

export async function POST(req: Request) {
  if (controlProxyEnabled()) {
    if (!demoCredentialsAllowed()) {
      const peek = (await req.clone().json().catch(() => ({}))) as { phone?: string };
      if (reservedDemoPhone(normalizePhone(peek.phone || ""))) {
        return NextResponse.json({ error: "手机号或密码错误" }, { status: 401 });
      }
    }
    return proxyAuthLogin(req);
  }
  // Malformed client payloads fall back to an empty object so the route
  // answers JSON (bad request) instead of an unhandled parse error.
  const body = (await req.json().catch(() => ({}))) as {
    phone?: string;
    email?: string;
    password?: string;
    smsCode?: string;
    mode?: string;
  };
  const mode = parseMode(body.mode);
  const phone = normalizePhone(body.phone || "");
  const email = (body.email || "").trim().toLowerCase();
  if (productionReservedPhone(phone)) {
    return NextResponse.json({ error: "手机号或密码错误" }, { status: 401 });
  }

  let user = email
    ? await prisma.user.findFirst({ where: { email } })
    : await prisma.user.findFirst({ where: { phone } });

  if (user && !demoCredentialsAllowed() && (user.id === DEMO_USER_ID || reservedDemoPhone(user.phone || ""))) {
    return NextResponse.json({ error: email ? "邮箱或密码错误" : "手机号或密码错误" }, { status: 401 });
  }

  if (mode === "password") {
    // Password sign-in remains for existing accounts only.
    if (!user) return NextResponse.json({ error: email ? "邮箱或密码错误" : "手机号或密码错误" }, { status: 401 });
    // Password sign-in is phone + password only. An SMS code is not a second
    // factor here; register, password reset, and SMS-mode login keep theirs.
    if (!verifyPassword(body.password || "", user.passwordHash)) {
      return NextResponse.json({ error: email ? "邮箱或密码错误" : "手机号或密码错误" }, { status: 401 });
    }
  } else {
    if (!isValidPhone(phone)) return NextResponse.json({ error: "请填写大陆 11 位手机号" }, { status: 400 });
    // SMS sign-in has no password; a code must never be optional, including
    // when legacy configuration disables an SMS requirement or uses a demo.
    try {
      await consumeSmsCode({ phone, purpose: "login", code: body.smsCode || "" });
    } catch (e) {
      if (e instanceof SmsError) {
        return NextResponse.json({ error: e.message }, { status: e.status });
      }
      throw e;
    }
    // Phone + SMS is the only sign-in path: a verified new phone becomes an
    // account instead of failing with a misleading password error.
    if (!user) {
      user = await prisma.user.create({
        data: {
          id: newId("user"),
          nickname: `用户${phone.slice(-4)}`,
          orgName: "未填写单位",
          phone,
          passwordHash: "",
          wallet: { create: { availableFen: 5000, frozenFen: 0 } },
          projects: { create: { name: "默认项目" } },
        },
      });
    }
  }

  const token = await createUserSession(user.id);
  const res = NextResponse.json({ user: publicUser(user), token });
  attachSessionCookie(res, token);
  return res;
}
