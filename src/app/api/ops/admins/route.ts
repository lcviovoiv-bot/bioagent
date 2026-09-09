import { NextResponse } from "next/server";
import {
  hashPassword,
  publicAdmin,
  requireOpsAdmin,
  serializePermissions,
  type OpsPermissionKey,
} from "@/lib/ops-auth";
import { SUB_ADMIN_PERMISSION_KEYS } from "@/lib/ops-permissions";
import { prisma } from "@/lib/db";

export async function GET(req: Request) {
  const auth = await requireOpsAdmin(req, { permission: "admins" });
  if ("error" in auth) return auth.error;

  const rows = await prisma.adminUser.findMany({
    orderBy: [{ role: "asc" }, { createdAt: "asc" }],
  });

  return NextResponse.json({
    items: rows.map(publicAdmin),
    total: rows.length,
  });
}

type CreateBody = {
  username?: string;
  password?: string;
  permissions?: string[];
};

/** Create a sub-admin (super only). */
export async function POST(req: Request) {
  const auth = await requireOpsAdmin(req, { permission: "admins" });
  if ("error" in auth) return auth.error;
  if (auth.admin.role !== "super") {
    return NextResponse.json({ error: "仅超级管理员可添加子管理员" }, { status: 403 });
  }

  let body: CreateBody;
  try {
    body = (await req.json()) as CreateBody;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const username = (body.username || "").trim();
  const password = body.password || "";
  if (!username) {
    return NextResponse.json({ error: "请填写用户名" }, { status: 400 });
  }
  if (username.length < 2 || username.length > 32) {
    return NextResponse.json({ error: "用户名长度需为 2–32 个字符" }, { status: 400 });
  }
  if (!/^[a-zA-Z0-9_\u4e00-\u9fa5.-]+$/.test(username)) {
    return NextResponse.json({ error: "用户名仅支持字母、数字、下划线、中文与 .-" }, { status: 400 });
  }
  if (!password || password.length < 6) {
    return NextResponse.json({ error: "密码至少 6 位" }, { status: 400 });
  }

  const existing = await prisma.adminUser.findUnique({ where: { username } });
  if (existing) {
    return NextResponse.json({ error: "用户名已存在" }, { status: 409 });
  }

  const allowed = new Set<string>(SUB_ADMIN_PERMISSION_KEYS);
  const permissions = (body.permissions || []).filter(
    (k): k is OpsPermissionKey => typeof k === "string" && allowed.has(k),
  );

  const row = await prisma.adminUser.create({
    data: {
      username,
      passwordHash: hashPassword(password),
      role: "sub",
      permissionsJson: serializePermissions(permissions),
      active: true,
    },
  });

  return NextResponse.json(publicAdmin(row), { status: 201 });
}
