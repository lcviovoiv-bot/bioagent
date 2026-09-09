import { NextRequest, NextResponse } from "next/server";
import {
  hashPassword,
  publicAdmin,
  requireOpsAdmin,
  serializePermissions,
  type OpsPermissionKey,
} from "@/lib/ops-auth";
import { SUB_ADMIN_PERMISSION_KEYS } from "@/lib/ops-permissions";
import { prisma } from "@/lib/db";

type PatchBody = {
  permissions?: string[];
  active?: boolean;
  password?: string;
};

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireOpsAdmin(req, { permission: "admins" });
  if ("error" in auth) return auth.error;

  const { id } = await ctx.params;
  const row = await prisma.adminUser.findUnique({ where: { id } });
  if (!row) {
    return NextResponse.json({ error: "管理员不存在" }, { status: 404 });
  }
  return NextResponse.json(publicAdmin(row));
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireOpsAdmin(req, { permission: "admins" });
  if ("error" in auth) return auth.error;
  if (auth.admin.role !== "super") {
    return NextResponse.json({ error: "仅超级管理员可编辑管理员" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const row = await prisma.adminUser.findUnique({ where: { id } });
  if (!row) {
    return NextResponse.json({ error: "管理员不存在" }, { status: 404 });
  }

  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return NextResponse.json({ error: "invalid json" }, { status: 400 });
  }

  const data: {
    permissionsJson?: string;
    active?: boolean;
    passwordHash?: string;
  } = {};

  if (Array.isArray(body.permissions)) {
    if (row.role === "super") {
      return NextResponse.json({ error: "超级管理员拥有全部权限，无需设置" }, { status: 400 });
    }
    const allowed = new Set<string>(SUB_ADMIN_PERMISSION_KEYS);
    const permissions = body.permissions.filter(
      (k): k is OpsPermissionKey => typeof k === "string" && allowed.has(k),
    );
    data.permissionsJson = serializePermissions(permissions);
  }

  if (typeof body.active === "boolean") {
    if (row.role === "super" && body.active === false) {
      const superCount = await prisma.adminUser.count({
        where: { role: "super", active: true },
      });
      if (superCount <= 1) {
        return NextResponse.json({ error: "不能停用最后一个超级管理员" }, { status: 400 });
      }
    }
    data.active = body.active;
  }

  if (typeof body.password === "string" && body.password.length > 0) {
    if (body.password.length < 6) {
      return NextResponse.json({ error: "密码至少 6 位" }, { status: 400 });
    }
    data.passwordHash = hashPassword(body.password);
  }

  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "无更新内容" }, { status: 400 });
  }

  const updated = await prisma.adminUser.update({ where: { id }, data });
  return NextResponse.json(publicAdmin(updated));
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireOpsAdmin(req, { permission: "admins" });
  if ("error" in auth) return auth.error;
  if (auth.admin.role !== "super") {
    return NextResponse.json({ error: "仅超级管理员可删除管理员" }, { status: 403 });
  }

  const { id } = await ctx.params;
  const row = await prisma.adminUser.findUnique({ where: { id } });
  if (!row) {
    return NextResponse.json({ error: "管理员不存在" }, { status: 404 });
  }

  if (row.role === "super") {
    const superCount = await prisma.adminUser.count({ where: { role: "super" } });
    if (superCount <= 1) {
      return NextResponse.json({ error: "不能删除最后一个超级管理员" }, { status: 400 });
    }
  }

  if (row.id === auth.admin.id) {
    return NextResponse.json({ error: "不能删除当前登录账号" }, { status: 400 });
  }

  await prisma.adminUser.delete({ where: { id } });
  return NextResponse.json({ ok: true, deleted: id });
}
