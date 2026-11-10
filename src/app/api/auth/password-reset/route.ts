import { NextResponse } from "next/server";
import { hashPassword, isValidPhone, normalizePhone, productionReservedPhone } from "@/lib/auth";
import { controlProxyEnabled, controlServiceToken } from "@/lib/control/config";
import { proxyAuthPasswordReset } from "@/lib/control/handlers";
import { prisma } from "@/lib/db";
import { SmsError, consumeSmsCode } from "@/lib/sms";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    phone?: string;
    password?: string;
    smsCode?: string;
  };
  const phone = normalizePhone(body.phone || "");
  if (!isValidPhone(phone)) {
    return NextResponse.json({ error: "请填写大陆 11 位手机号" }, { status: 400 });
  }
  if (productionReservedPhone(phone)) {
    return NextResponse.json({ error: "该手机号不可用" }, { status: 403 });
  }
  if (!body.password || body.password.length < 6) {
    return NextResponse.json({ error: "新密码至少 6 位" }, { status: 400 });
  }

  // Fail before consuming an OTP if the trusted Go channel is unconfigured.
  if (controlProxyEnabled() && !controlServiceToken()) {
    return NextResponse.json({ error: "control_service_unconfigured" }, { status: 503 });
  }
  try {
    await consumeSmsCode({ phone, purpose: "reset-password", code: body.smsCode || "" });
  } catch (error) {
    if (error instanceof SmsError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  if (controlProxyEnabled()) {
    return proxyAuthPasswordReset(req, JSON.stringify({ phone, password: body.password }));
  }

  const user = await prisma.user.findFirst({ where: { phone } });
  if (!user) return NextResponse.json({ error: "该手机号未注册" }, { status: 404 });

  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: hashPassword(body.password) },
    }),
    // A password reset invalidates all existing browser and CLI-derived user
    // sessions. The user must authenticate again with the new credential.
    prisma.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);

  return NextResponse.json({ ok: true });
}
