import { NextResponse } from "next/server";
import { copyFile, mkdir, rm, stat } from "fs/promises";
import { dirname } from "path";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { blobPath } from "@/lib/files";
import { parseFileName } from "@/lib/files/directory";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { canWriteProject } from "@/lib/projects/access";
import { assertSameOrigin, SettingsHttpError } from "@/lib/settings/http";
import { deleteProjectFile, serializeFile, UploadError } from "@/lib/uploads/session";

export const dynamic = "force-dynamic";

function normalizedSegments(relPath: string): string[] {
  return relPath.replace(/\\/g, "/").split("/").filter(Boolean);
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

/**
 * PATCH /api/files/[id] —— 重命名（对齐上游 `PATCH /v2/files/{file_id}`）。
 *
 * 只改 basename，目录不变；`relPath` 是路径真源，所以命名列和末段一起改，
 * 字节也要跟着搬（否则下载面按新路径找不到文件）。权限沿用
 * `resolveProjectFileAccess`：viewer 只读，editor 及以上可写。
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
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

  const { id } = await ctx.params;
  const body = (await req.json().catch(() => null)) as { name?: unknown; new_name?: unknown } | null;
  const parsed = parseFileName(body?.name ?? body?.new_name);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const file = await prisma.projectFile.findUnique({ where: { id } });
  if (!file) return NextResponse.json({ error: "file_not_found" }, { status: 404 });

  const access = await resolveProjectFileAccess(userId, file);
  if (!access) return NextResponse.json({ error: "file_not_found" }, { status: 404 });
  if (!canWriteProject(access.role)) {
    return NextResponse.json({ error: "project_read_only" }, { status: 403 });
  }
  // 文件夹的 relPath 末段是内部 id，改名需要整棵子树搬移（上游走流式接口），
  // 本轮显式拒绝而不是改一半。
  if (file.kind === "folder") {
    return NextResponse.json({ error: "folder_rename_requires_stream" }, { status: 400 });
  }

  const segments = normalizedSegments(file.relPath);
  if (segments.length < 3) return NextResponse.json({ error: "file_not_found" }, { status: 404 });
  const oldName = segments[segments.length - 1];
  const oldDir = segments.slice(0, -1).join("/");
  const nextSegments = [...segments.slice(0, -1), parsed.name];
  const nextRelPath = nextSegments.join("/");

  if (nextRelPath === segments.join("/") && file.name === parsed.name) {
    return NextResponse.json({ ok: true, file: serializeFile(file) });
  }

  // 同目录同名（按 name 列）或同路径（按 relPath）都算冲突，绝不覆盖。
  const candidates = await prisma.projectFile.findMany({
    where: { projectId: file.projectId, name: parsed.name, NOT: { id: file.id } },
    select: { id: true, relPath: true },
  });
  const nameClash = candidates.some((row) => normalizedSegments(row.relPath).slice(0, -1).join("/") === oldDir);
  const pathClash = await prisma.projectFile.findFirst({
    where: { projectId: file.projectId, relPath: nextRelPath, NOT: { id: file.id } },
    select: { id: true },
  });
  if (nameClash || pathClash) {
    return NextResponse.json({ error: "file_name_conflict" }, { status: 409 });
  }

  const source = blobPath(segments);
  const target = blobPath(nextSegments);
  const movedBytes = source !== target;
  const sourceExists = await isFile(source);
  if (movedBytes && sourceExists && (await isFile(target))) {
    return NextResponse.json({ error: "file_name_conflict" }, { status: 409 });
  }

  let copied = false;
  try {
    if (movedBytes && sourceExists) {
      await mkdir(dirname(target), { recursive: true });
      await copyFile(source, target);
      copied = true;
    }
    const updated = await prisma.projectFile.update({
      where: { id: file.id },
      data: { name: parsed.name, relPath: nextRelPath },
    });
    // 库已经指向新位置；旧字节删不掉只是留个孤儿，不能反过来让改名失败。
    if (copied) await rm(source, { force: true }).catch(() => undefined);
    return NextResponse.json({ ok: true, file: serializeFile(updated) });
  } catch {
    if (copied) await rm(target, { force: true }).catch(() => undefined);
    return NextResponse.json({ error: "rename_failed" }, { status: 500 });
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  const { id } = await ctx.params;
  try {
    const result = await deleteProjectFile({ userId, fileId: id });
    return NextResponse.json(result);
  } catch (e) {
    if (e instanceof UploadError) {
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
}
