import { NextResponse } from "next/server";
import { publicAdmin, requireOpsAdmin } from "@/lib/ops-auth";
import { prisma } from "@/lib/db";

export async function GET(req: Request) {
  const auth = await requireOpsAdmin(req);
  if ("error" in auth) return auth.error;

  const row = await prisma.adminUser.findUnique({ where: { id: auth.admin.id } });
  if (!row || !row.active) {
    return NextResponse.json({ error: "未登录或会话无效，请重新登录履约台" }, { status: 401 });
  }

  return NextResponse.json({ ok: true, admin: publicAdmin(row) });
}
