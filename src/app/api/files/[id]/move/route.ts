import { NextResponse } from "next/server";
import { copyFile, mkdir, rm } from "fs/promises";
import { basename, dirname } from "path";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { blobPath } from "@/lib/files";
import { CrossProjectMoveError, moveProjectFile } from "@/lib/files/cross-project-move";
import { assertSameOrigin } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/files/[id]/move
 *
 * 两种用法，同一入口：
 *  1. 同项目换目录（既有）：`{ folderId }`，folderId 必须属于文件所在项目。
 *     UI 的上传落位与拖拽换目录都走这条。
 *  2. 跨项目搬移（对齐上游 `POST /v2/files/move-to-path`）：`{ destProjectId, folderId? }`。
 *     上游字段名是 `dest_project_id`，这里两种写法都收，值必须是自己名下的项目；
 *     `folderId` 省略时落到目标项目根。文件夹暂不支持（上游走 SSE 进度流）。
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as
      | { folderId?: unknown; destProjectId?: unknown; dest_project_id?: unknown }
      | null;
    const folderId = typeof body?.folderId === "string" ? body.folderId : "";
    const rawDest = body?.destProjectId ?? body?.dest_project_id;
    const destProjectId = typeof rawDest === "string" ? rawDest.trim() : "";

    if (destProjectId) {
      const moved = await moveProjectFile({
        userId,
        fileId: id,
        destProjectId,
        destFolderId: folderId || undefined,
      });
      return NextResponse.json(moved);
    }

    if (!folderId) return NextResponse.json({ error: "folder_required" }, { status: 400 });
    const file = await prisma.projectFile.findFirst({
      where: { id, project: { userId } },
      include: { project: { select: { id: true } } },
    });
    if (!file) return NextResponse.json({ error: "file_not_found" }, { status: 404 });
    const folder = await prisma.projectFile.findFirst({
      where: { id: folderId, projectId: file.projectId, kind: "folder" },
      select: { id: true },
    });
    if (!folder) return NextResponse.json({ error: "folder_not_found" }, { status: 404 });
    const name = basename(file.relPath);
    const relPath = userId + "/" + file.projectId + "/folders/" + folder.id + "/" + name;
    if (relPath !== file.relPath) {
      const source = blobPath([file.relPath]);
      const target = blobPath([relPath]);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(source, target);
      await rm(source, { force: true }).catch(() => undefined);
      await prisma.projectFile.update({ where: { id: file.id }, data: { relPath } });
    }
    return NextResponse.json({ ok: true, relPath });
  } catch (error) {
    if (error instanceof CrossProjectMoveError) {
      return NextResponse.json({ error: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: "move_failed" }, { status: 500 });
  }
}
