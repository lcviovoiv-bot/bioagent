import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { createOpsCliSession, productionDefaultAdminPassword, SUPER_ADMIN_ROLE, unauthorized, verifyPassword } from "@/lib/auth";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { username?: string; password?: string };
  // Same rule as /api/ops/login: an omitted username must not silently resolve
  // to the built-in `admin` account.
  const username = (body.username || "").trim();
  if (!username) {
    return NextResponse.json({ error: "username_required" }, { status: 400 });
  }
  const row = await prisma.adminUser.findUnique({ where: { username } });
  const password = body.password || "";
  if (!row?.active || !verifyPassword(password, row.passwordHash) || productionDefaultAdminPassword(password, row.passwordHash)) {
    return unauthorized("管理员账号或密码错误");
  }
  if (row.role !== SUPER_ADMIN_ROLE) {
    return NextResponse.json({ error: "ops_cli_requires_super" }, { status: 403 });
  }
  const { token, expiresAt } = await createOpsCliSession(row.id);
  await prisma.opsAudit.create({
    data: { adminUserId: row.id, action: "ai_ops_login", note: "ops cli session" },
  });
  return NextResponse.json({
    ok: true,
    token,
    expiresAt: expiresAt.toISOString(),
    username: row.username,
    role: row.role,
  });
}
