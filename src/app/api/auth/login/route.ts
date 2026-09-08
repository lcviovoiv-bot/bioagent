import { NextResponse } from "next/server";
import {
  isValidPhone,
  issueToken,
  normalizePhone,
  publicUser,
  verifyPassword,
} from "@/lib/auth";
import { prisma } from "@/lib/db";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    phone?: string;
    password?: string;
  };

  const phone = normalizePhone(body.phone || "");
  const password = body.password || "";

  if (!isValidPhone(phone)) {
    return NextResponse.json({ error: "请填写正确的 11 位手机号" }, { status: 400 });
  }
  if (!password) {
    return NextResponse.json({ error: "请填写密码" }, { status: 400 });
  }

  const user = await prisma.user.findFirst({ where: { phone } });
  if (!user || !user.passwordHash || !verifyPassword(password, user.passwordHash)) {
    return NextResponse.json({ error: "手机号或密码错误" }, { status: 401 });
  }

  const token = issueToken(user.id);
  return NextResponse.json({
    ok: true,
    token,
    userId: user.id,
    user: publicUser(user),
  });
}
