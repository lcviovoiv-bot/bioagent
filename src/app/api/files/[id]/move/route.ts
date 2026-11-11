import { NextResponse } from "next/server";
import { copyFile, mkdir, rm } from "fs/promises";
import { basename, dirname } from "path";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { blobPath } from "@/lib/files";
import { assertSameOrigin } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
    const { id } = await ctx.params;
    const body = (await req.json().catch(() => null)) as { folderId?: unknown } | null;
    const folderId = typeof body?.folderId === "string" ? body.folderId : "";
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
  } catch {
    return NextResponse.json({ error: "move_failed" }, { status: 500 });
  }
}
