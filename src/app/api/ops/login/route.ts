import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { attachOpsCookie, createAdminSession, productionDefaultAdminPassword, unauthorized, verifyPassword } from "@/lib/auth";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { username?: string; password?: string };
  // No default username. `body.username || DEMO_ADMIN_USER` meant a blank field
  // still authenticated as the built-in account, so the caller never had to know
  // which admin it was logging in as — and the fallback advertised that name.
  const username = (body.username || "").trim();
  if (!username) {
    return NextResponse.json({ error: "username_required" }, { status: 400 });
  }
  const row = await prisma.adminUser.findUnique({ where: { username } });
  const password = body.password || "";
  if (!row?.active || !verifyPassword(password, row.passwordHash) || productionDefaultAdminPassword(password, row.passwordHash)) {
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
