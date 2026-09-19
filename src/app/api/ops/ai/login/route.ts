import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  createOpsCliSession,
  DEMO_ADMIN_USER,
  SUPER_ADMIN_ROLE,
  unauthorized,
  verifyPassword,
} from "@/lib/auth";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { username?: string; password?: string };
  const username = (body.username || DEMO_ADMIN_USER).trim();
  const row = await prisma.adminUser.findUnique({ where: { username } });
  if (!row?.active || !verifyPassword(body.password || "", row.passwordHash)) {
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
