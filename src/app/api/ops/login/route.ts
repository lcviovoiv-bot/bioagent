import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { attachOpsCookie, createAdminSession, DEMO_ADMIN_USER, unauthorized, verifyPassword } from "@/lib/auth";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { username?: string; password?: string };
  const username = (body.username || DEMO_ADMIN_USER).trim();
  const row = await prisma.adminUser.findUnique({ where: { username } });
  if (!row?.active || !verifyPassword(body.password || "", row.passwordHash)) {
    return unauthorized("管理员账号或密码错误");
  }
  const token = await createAdminSession(row.id);
  await prisma.opsAudit.create({
    data: { adminUserId: row.id, action: "login", note: "ops session" },
  });
  const res = NextResponse.json({ ok: true, username: row.username, role: row.role });
  attachOpsCookie(res, token);
  return res;
}
