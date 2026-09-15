import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { attachSessionCookies, issueToken, normalizePhone, publicUser, verifyPassword } from "@/lib/auth";

export async function POST(req: Request) {
  const body = (await req.json()) as { phone?: string; password?: string };
  const phone = normalizePhone(body.phone || "");
  const user = await prisma.user.findFirst({ where: { phone } });
  if (!user || !verifyPassword(body.password || "", user.passwordHash)) {
    return NextResponse.json({ error: "手机号或密码错误" }, { status: 401 });
  }
  const token = issueToken(user.id);
  const res = NextResponse.json({ user: publicUser(user), token });
  attachSessionCookies(res, user.id, token);
  return res;
}
