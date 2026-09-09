import { NextResponse } from "next/server";
import {
  DEMO_OPS_PASSWORD,
  DEMO_OPS_USERNAME,
  issueOpsToken,
  publicAdmin,
  verifyPassword,
} from "@/lib/ops-auth";
import { prisma } from "@/lib/db";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    username?: string;
    password?: string;
  };

  const username = (body.username || "").trim();
  const password = body.password || "";

  if (!username) {
    return NextResponse.json({ error: "请填写用户名" }, { status: 400 });
  }
  if (!password) {
    return NextResponse.json({ error: "请填写密码" }, { status: 400 });
  }

  const admin = await prisma.adminUser.findUnique({ where: { username } });
  if (!admin || !admin.passwordHash || !verifyPassword(password, admin.passwordHash)) {
    return NextResponse.json({ error: "用户名或密码错误" }, { status: 401 });
  }
  if (!admin.active) {
    return NextResponse.json({ error: "账号已停用" }, { status: 403 });
  }

  const token = issueOpsToken(admin.id);
  return NextResponse.json({
    ok: true,
    token,
    adminId: admin.id,
    admin: publicAdmin(admin),
    hint:
      username === DEMO_OPS_USERNAME && password === DEMO_OPS_PASSWORD
        ? "演示超管账号，生产环境请尽快修改密码"
        : undefined,
  });
}
