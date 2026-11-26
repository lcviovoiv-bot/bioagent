import { NextResponse } from "next/server";
import { copyFile, mkdir, rm, stat } from "fs/promises";
import { dirname } from "path";
import { ownedUploadProject, UploadError } from "@/lib/uploads/session";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { blobPath } from "@/lib/files";
import {
  MAX_FOLDER_RENAME_ROWS,
  MAX_TREE_ROWS,
  parseFolderName,
  parseTreePrefix,
} from "@/lib/files/directory";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { canWriteProject, resolveProjectAccess } from "@/lib/projects/access";
import { assertSameOrigin, SettingsHttpError } from "@/lib/settings/http";

export const dynamic = "force-dynamic";

/** 项目根下的协议目录：它们是 in/out/folders 三种语义的入口，不是普通目录。 */
const PROTOCOL_ROOTS = new Set(["in", "out", "folders"]);

function normalizeSegments(relPath: string): string[] {
  return relPath.replace(/\\/g, "/").split("/").filter(Boolean);
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;
  try {
    assertSameOrigin(req);
    const body = (await req.json().catch(() => null)) as { name?: unknown; projectId?: string; parent?: unknown } | null;
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 80 || /[\/\x00-\x1f]/.test(name)) {
      return NextResponse.json({ error: "invalid_folder_name" }, { status: 400 });
    }
    const project = await ownedUploadProject(userId, body?.projectId);
    const root = userId + "/" + project.id + "/folders";
    let parent = root;
    if (body?.parent !== undefined) {
      if (typeof body.parent !== "string") return NextResponse.json({ error: "invalid_parent" }, { status: 400 });
      const row = await prisma.projectFile.findFirst({
        where: { projectId: project.id, kind: "folder", relPath: body.parent }, select: { relPath: true },
      });
      if (!row) return NextResponse.json({ error: "folder_not_found" }, { status: 404 });
      parent = row.relPath;
    }
    const siblings = await prisma.projectFile.findMany({ where: { projectId: project.id, kind: "folder", name, relPath: { startsWith: parent + "/" } }, select: { relPath: true } });
    if (siblings.some(row => !row.relPath.slice(parent.length + 1).includes("/"))) {
      return NextResponse.json({ error: "folder_exists" }, { status: 409 });
    }
    const folder = await prisma.projectFile.create({
      data: {
        projectId: project.id,
        kind: "folder",
        name,
        relPath: parent + "/" + crypto.randomUUID(),
        mime: "inode/directory",
        size: BigInt(0),
        uploadMethod: "folder",
        byteFidelity: "generated",
      },
      select: { id: true, name: true, kind: true, relPath: true, createdAt: true },
    });
    return NextResponse.json({ file: folder }, { status: 201 });
  } catch (error) {
    if (error instanceof UploadError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: "folder_create_failed" }, { status: 500 });
  }
}

type RenameBody = {
  path?: unknown;
  name?: unknown;
  new_name?: unknown;
  projectId?: unknown;
  project_id?: unknown;
};

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "private, no-store" } });
}

/**
 * PATCH /api/files/folder —— 目录重命名（对齐上游 `POST /v2/files/folders/rename`）。
 *
 * 上游用 SSE 推进度；我方没有流式面，因此做成**有界同步重命名**：
 *  - 先全量校验（项目可写、目录下每一条都可读可写、目标不冲突、行数 ≤ 500），
 *    任一条不满足就整单拒绝，绝不改一半；
 *  - 通过后在一个事务里改 `relPath` 前缀与 `name`，再 best-effort 搬字节；
 *  - 受影响行 > 500 直接 `409 folder_rename_requires_stream` —— 诚实地说明这是
 *    有界实现，而不是假装流式或截断重命名。
 *
 * 入参 `{ path, name }`（`new_name` 同义）。`path` 是相对项目根的目录前缀；
 * 可选 `projectId`（缺省 = 当前用户最早创建的项目，与 `POST /api/files/folder` 一致）。
 *
 * 两种目录形态：
 *  - 显式目录行（`kind=folder`，`relPath = <owner>/<project>/folders/<id>`）：relPath
 *    里的 id 是句柄（上传/搬移都按 id 拼路径），所以只改展示名 `name`，不动子树。
 *  - 隐式目录（没有目录行，靠 `<prefix>/...` 的行聚合出来，例如 `out/<cid>`）：
 *    把整棵子树的 `relPath` 前缀换掉，`name` 只在末段就是旧目录名时同步。
 */
export async function PATCH(req: Request) {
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

  const body = (await req.json().catch(() => null)) as RenameBody | null;
  if (typeof body?.path !== "string" || !body.path) return fail("folder_path_required", 400);
  const prefix = parseTreePrefix(body.path);
  if (!prefix.ok) return fail(prefix.error, 400);
  const segments = prefix.segments;
  // 项目根本身 / in、out、folders 三个协议目录不是可重命名的普通目录。
  if (!segments.length) return fail("folder_path_required", 400);
  if (segments.length === 1 && PROTOCOL_ROOTS.has(segments[0])) return fail("invalid_path", 400);

  const parsedName = parseFolderName(body?.name ?? body?.new_name);
  if (!parsedName.ok) return fail(parsedName.error, 400);
  const newName = parsedName.name;

  let access = null as Awaited<ReturnType<typeof resolveProjectAccess>>;
  const requestedProject = body?.projectId ?? body?.project_id;
  if (typeof requestedProject === "string" && requestedProject) {
    access = await resolveProjectAccess(userId, requestedProject);
  } else {
    const first = await prisma.project.findFirst({
      where: { userId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (first) access = await resolveProjectAccess(userId, first.id);
  }
  // 项目不可读与不存在都回 404：不让人用重命名探测别人的项目。
  if (!access || access.role === "none") return fail("project_not_found", 404);

  const projectId = access.project.id;
  const ownerId = access.project.userId;
  const parentSegments = segments.slice(0, -1);
  const oldName = segments[segments.length - 1];
  // 根目录下不能占用协议命名空间（改名成 out 会把上传目录和结果目录混在一起）。
  if (!parentSegments.length && PROTOCOL_ROOTS.has(newName)) return fail("invalid_folder_name", 400);

  const baseSegments = [ownerId, projectId];
  const sourcePath = [...baseSegments, ...segments];
  const sourceSlash = sourcePath.join("/");
  const sourceBackslash = sourcePath.join("\\");

  const rows = await prisma.projectFile.findMany({
    where: {
      projectId,
      OR: [
        { relPath: sourceSlash },
        { relPath: sourceBackslash },
        { relPath: { startsWith: `${sourceSlash}/` } },
        { relPath: { startsWith: `${sourceBackslash}\\` } },
      ],
    },
    select: { id: true, projectId: true, name: true, relPath: true, kind: true, sourceRef: true },
    orderBy: { relPath: "asc" },
    take: MAX_TREE_ROWS + 1,
  });
  if (rows.length > MAX_TREE_ROWS) return fail("folder_rename_requires_stream", 409);

  const exact = rows.find((row) => row.relPath.replace(/\\/g, "/") === sourceSlash);
  const descendants = rows.filter((row) => row.relPath.replace(/\\/g, "/").startsWith(`${sourceSlash}/`));
  // 目录路径却指向一条文件行：不是目录，按不存在处理，避免把同名文件当目录改名。
  if (exact && exact.kind !== "folder") return fail("folder_not_found", 404);
  if (!exact && !descendants.length) return fail("folder_not_found", 404);

  const explicit = exact ?? null;
  // 显式目录行只改展示名；隐式目录改写整棵子树的前缀。
  const affected = explicit ? [explicit] : descendants;
  // 权限先按项目角色拦一次（viewer 立即 403），再逐条判定任务可见性。
  if (!canWriteProject(access.role)) return fail("project_read_only", 403);
  if (affected.length > MAX_FOLDER_RENAME_ROWS) return fail("folder_rename_requires_stream", 409);
  // 先全量校验：任一条不可读 → 404（不泄露子树），可读但只读 → 403，且一条不改。
  for (const row of rows) {
    const rowAccess = await resolveProjectFileAccess(userId, row);
    if (!rowAccess) return fail("folder_not_found", 404);
    if (!canWriteProject(rowAccess.role)) return fail("project_read_only", 403);
  }

  const nextSegments = [...baseSegments, ...parentSegments, newName];
  const nextSlash = nextSegments.join("/");
  const nextBackslash = nextSegments.join("\\");

  if (explicit ? explicit.name === newName : oldName === newName) {
    return NextResponse.json({ ok: true, renamed: 0, path: segments.join("/") });
  }

  // 目标冲突：同路径、同路径下的子树、或同父目录下同名目录行，都算重名。
  const sourceIds = rows.map((row) => row.id);
  const collisions = await prisma.projectFile.findMany({
    where: {
      projectId,
      id: { notIn: sourceIds },
      OR: [
        { relPath: nextSlash },
        { relPath: nextBackslash },
        { relPath: { startsWith: `${nextSlash}/` } },
        { relPath: { startsWith: `${nextBackslash}\\` } },
      ],
    },
    select: { id: true },
    take: 1,
  });
  const parentSlash = [...baseSegments, ...parentSegments].join("/");
  const sameNameRows = await prisma.projectFile.findMany({
    where: { projectId, kind: "folder", name: newName },
    select: { id: true, relPath: true },
  });
  const nameClash = sameNameRows.some(
    (row) =>
      !sourceIds.includes(row.id) &&
      normalizeSegments(row.relPath).slice(0, -1).join("/") === parentSlash,
  );
  if (collisions.length || nameClash) return fail("folder_name_conflict", 409);

  type Update = { id: string; relPath?: string; name?: string };
  const updates: Update[] = [];
  const moves: { from: string; to: string }[] = [];

  if (explicit) {
    updates.push({ id: explicit.id, name: newName });
  } else {
    for (const row of descendants) {
      const rowSegments = normalizeSegments(row.relPath);
      const rest = rowSegments.slice(sourcePath.length);
      const nextRelPath = [...nextSegments, ...rest].join("/");
      // 末段就是旧目录名的行（目录节点自带名字的历史形态）要同步展示名；
      // 普通文件名不受影响。
      const leaf = rowSegments[rowSegments.length - 1];
      updates.push({
        id: row.id,
        relPath: nextRelPath,
        ...(leaf === oldName && row.name === oldName ? { name: newName } : {}),
      });
      if (row.kind === "folder") continue;
      const from = blobPath(rowSegments);
      const to = blobPath([...nextSegments, ...rest]);
      if (from === to) continue;
      if (!(await isFile(from))) continue;
      // 目标位置已有字节（库里没有对应行 = 孤儿）时不覆盖，按冲突拒绝。
      if (await isFile(to)) return fail("folder_name_conflict", 409);
      moves.push({ from, to });
    }
  }

  const copied: string[] = [];
  try {
    for (const move of moves) {
      await mkdir(dirname(move.to), { recursive: true });
      await copyFile(move.from, move.to);
      copied.push(move.to);
    }
    await prisma.$transaction(async (tx) => {
      for (const update of updates) {
        await tx.projectFile.update({
          where: { id: update.id },
          data: {
            ...(update.relPath ? { relPath: update.relPath } : {}),
            ...(update.name ? { name: update.name } : {}),
          },
        });
      }
    }, { timeout: 30_000, maxWait: 5_000 });
  } catch {
    // 库事务失败时把已经拷过去的新字节撤掉；旧字节还在原位，不会丢。
    for (const target of copied) await rm(target, { force: true }).catch(() => undefined);
    return fail("rename_failed", 500);
  }

  // 库已经指向新位置；旧字节删不掉只是留个孤儿，不能让已成功的改名变成 500。
  for (const move of moves) await rm(move.from, { force: true }).catch(() => undefined);

  return NextResponse.json({
    ok: true,
    renamed: updates.length,
    path: explicit ? segments.join("/") : nextSegments.slice(baseSegments.length).join("/"),
  });
}
