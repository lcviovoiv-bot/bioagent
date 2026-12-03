import { NextResponse } from "next/server";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { basename, dirname } from "node:path";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { blobPath } from "@/lib/files";
import { parseTreePrefix } from "@/lib/files/directory";
import { canWriteProject, resolveProjectAccess } from "@/lib/projects/access";
import { assertSameOrigin, readJsonObject } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "private, no-store" } as const;
const BODY_LIMIT = 16 * 1024;

/**
 * `POST /api/files/move-to-path` —— 上游 `Iv`（单文件移动，普通 JSON）。
 *
 * 与 `/folders/move/stream` 的分工：这条是**单文件**、**同项目**、同步返回；
 * 目录搬家走 SSE 才是上游的原意（`INV-03` §E1-3）。
 *
 * 目标路径是显式目录（`dest_path`），文件名不变 —— 改名走 `PUT /{id}/rename`，
 * 两条职责不重叠。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, BODY_LIMIT);
    const fileId = typeof body.file_id === "string" ? body.file_id : typeof body.fileId === "string" ? body.fileId : "";
    if (!fileId) return NextResponse.json({ error: "file_id_required" }, { status: 400, headers: NO_STORE });

    const dest = parseTreePrefix(typeof body.dest_path === "string" ? body.dest_path : "");
    if (!dest.ok) return NextResponse.json({ error: dest.error }, { status: 400, headers: NO_STORE });

    const row = await prisma.projectFile.findUnique({
      where: { id: fileId },
      select: { id: true, projectId: true, relPath: true, kind: true },
    });
    if (!row) return NextResponse.json({ error: "file_not_found" }, { status: 404, headers: NO_STORE });
    if (row.kind === "folder") {
      return NextResponse.json({ error: "folder_move_requires_stream" }, { status: 400, headers: NO_STORE });
    }

    const access = await resolveProjectAccess(userId, row.projectId);
    if (!access || !canWriteProject(access.role)) {
      // 只读成员与无关用户同样回 404：不通过 403 泄露「这个文件存在」。
      return NextResponse.json({ error: "file_not_found" }, { status: 404, headers: NO_STORE });
    }

    const ownerId = access.project.userId;
    const name = basename(row.relPath.replace(/\\/g, "/"));
    const target = [ownerId, row.projectId, ...dest.segments, name].join("/");
    const current = row.relPath.replace(/\\/g, "/");
    if (target === current) {
      return NextResponse.json({ ok: true, file_id: row.id, path: current, moved: false }, { headers: NO_STORE });
    }

    const clash = await prisma.projectFile.findFirst({ where: { relPath: target, NOT: { id: row.id } }, select: { id: true } });
    if (clash) return NextResponse.json({ error: "dest_conflict" }, { status: 409, headers: NO_STORE });

    const from = blobPath(current.split("/"));
    const to = blobPath(target.split("/"));
    await mkdir(dirname(to), { recursive: true });
    try {
      // 先复制字节再改库：改库失败最多留一份多余副本，反过来会丢字节。
      await copyFile(from, to);
      await prisma.projectFile.update({ where: { id: row.id }, data: { relPath: target } });
    } catch (error) {
      await rm(to, { force: true }).catch(() => undefined);
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") return NextResponse.json({ error: "file_not_found" }, { status: 404, headers: NO_STORE });
      throw error;
    }
    // 旧副本删不掉不算失败：库已经指向新位置。
    await rm(from, { force: true }).catch(() => undefined);

    return NextResponse.json({ ok: true, file_id: row.id, path: target, moved: true }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400, headers: NO_STORE });
  }
}
