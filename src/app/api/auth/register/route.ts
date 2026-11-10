import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { attachSessionCookie, createUserSession, hashPassword, isValidPhone, normalizePhone, productionReservedPhone, publicUser } from "@/lib/auth";
import { controlProxyEnabled, controlServiceToken } from "@/lib/control/config";
import { proxyAuthRegister } from "@/lib/control/handlers";
import { newId } from "@/lib/ids";
import { SmsError, consumeSmsCode, smsRequired } from "@/lib/sms";

export async function POST(req: Request) {
  // Malformed client payloads fall back to an empty object so the route
  // answers JSON (bad request) instead of an unhandled parse error.
  const body = (await req.json().catch(() => ({}))) as {
    phone?: string;
    password?: string;
    nickname?: string;
    orgName?: string;
    smsCode?: string;
  };
  const phone = normalizePhone(body.phone || "");
  if (!isValidPhone(phone)) return NextResponse.json({ error: "请填写大陆 11 位手机号" }, { status: 400 });
  if (productionReservedPhone(phone)) return NextResponse.json({ error: "该手机号不可用" }, { status: 403 });
  if (!body.password || body.password.length < 6) return NextResponse.json({ error: "密码至少 6 位" }, { status: 400 });
  // Fail before consuming an OTP if the trusted Go channel is unconfigured.
  if (controlProxyEnabled() && !controlServiceToken()) {
    return NextResponse.json({ error: "control_service_unconfigured" }, { status: 503 });
  }
  if (smsRequired("register", phone)) {
    try {
      await consumeSmsCode({ phone, purpose: "register", code: body.smsCode || "" });
    } catch (e) {
      if (e instanceof SmsError) {
        return NextResponse.json({ error: e.message }, { status: e.status });
      }
      throw e;
    }
  }
  if (controlProxyEnabled()) {
    return proxyAuthRegister(
      req,
      JSON.stringify({
        phone,
        password: body.password,
        nickname: body.nickname || "",
      }),
    );
  }
  const exists = await prisma.user.findFirst({ where: { phone } });
  if (exists) return NextResponse.json({ error: "该手机号已注册" }, { status: 409 });
  const user = await prisma.user.create({
    data: {
      id: newId("user"),
      nickname: body.nickname || "研究者",
      orgName: body.orgName || "未填写单位",
      phone,
      passwordHash: hashPassword(body.password),
      wallet: { create: { availableFen: 5000, frozenFen: 0 } },
      projects: { create: { name: "默认项目" } },
    },
  });
  const token = await createUserSession(user.id);
  const res = NextResponse.json({ user: publicUser(user), token });
  attachSessionCookie(res, token);
  return res;
}
