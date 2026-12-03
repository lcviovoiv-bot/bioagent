import { NextResponse } from "next/server";
import { rm } from "fs/promises";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { blobPath } from "@/lib/files";
import { MAX_BULK_DELETE } from "@/lib/files/directory";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { canWriteProject } from "@/lib/projects/access";
import { assertSameOrigin, SettingsHttpError } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/files/bulk-delete —— 批量删除（对齐上游 `POST /v2/files/bulk-delete`）。
 *
 * 语义是**整批原子**：先逐条判权限，任一条不可写就 403 且一条都不删；全部
 * 可写才在一个事务里删库。字节清理在提交后 best-effort（Windows 文件锁
 * 不能让一次已成功的删除变成 500）。
 *
 * 入参 `{ ids: string[] }`，去重后上限 100，空数组 400。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
  } catch (error) {
    if (error instanceof SettingsHttpError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    throw error;
  }

  const body = (await req.json().catch(() => null)) as { ids?: unknown } | null;
  if (!Array.isArray(body?.ids) || body.ids.some((id) => typeof id !== "string" || !id.trim())) {
    return NextResponse.json({ error: "invalid_ids" }, { status: 400 });
  }
  const ids = [...new Set((body.ids as string[]).map((id) => id.trim()))];
  if (!ids.length) return NextResponse.json({ error: "ids_required" }, { status: 400 });
  if (ids.length > MAX_BULK_DELETE) {
    return NextResponse.json({ error: "too_many_ids" }, { status: 400 });
  }

  const rows = await prisma.projectFile.findMany({
    where: { id: { in: ids } },
    select: { id: true, projectId: true, relPath: true, sourceRef: true, kind: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));

  const allowed: typeof rows = [];
  const denied: string[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      denied.push(id);
      continue;
    }
    // 与单文件面同一判定入口：任务产物的可见性跟随任务，不只看项目角色。
    const access = await resolveProjectFileAccess(userId, row);
    if (!access || !canWriteProject(access.role)) {
      denied.push(id);
      continue;
    }
    allowed.push(row);
  }

  if (denied.length) {
    return NextResponse.json({ error: "forbidden", deleted: [], denied }, { status: 403 });
  }

  try {
    await prisma.$transaction(async (tx) => {
      for (const row of allowed) {
        await tx.projectFile.delete({ where: { id: row.id } });
      }
    });
  } catch {
    return NextResponse.json({ error: "delete_failed", deleted: [], denied: [] }, { status: 500 });
  }

  for (const row of allowed) {
    if (row.kind === "folder") continue;
    await rm(blobPath(row.relPath.replace(/\\/g, "/").split("/")), { force: true }).catch(() => undefined);
  }

  return NextResponse.json({ deleted: allowed.map((row) => row.id), denied: [] });
}
