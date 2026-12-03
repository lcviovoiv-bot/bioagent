import { NextResponse } from "next/server";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";

import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { planFolderMove, SSE_HEADERS, sseStream } from "@/lib/file-download";
import { blobPath } from "@/lib/files";
import { parseFolderName, parseTreePrefix } from "@/lib/files/directory";
import { requireWritableProject } from "@/lib/projects/access";
import { assertSameOrigin, readJsonObject } from "@/lib/settings/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** 上游超时 `6e5` = 600s（`INV-03` §E1-3）。 */
const IDLE_TIMEOUT_MS = 600 * 1000;
const BODY_LIMIT = 64 * 1024;
const MAX_MOVE_ROWS = 5000;

function stringField(body: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = body[key];
    if (typeof value === "string") return value;
  }
  return "";
}

/**
 * `POST /api/files/folders/move/stream` —— 目录移动（SSE）。
 *
 * 上游**只有** SSE 版（`INV-03` §E1-3：`/v2/files/folders/move` 不带
 * `/stream` 在归档中不存在），参数是显式的三个路径字段而不是 `ids[]`：
 * `{source_project_id, source_path, folder_name, dest_project_id, dest_path}`。
 *
 * 事件：`progress` `{moved, total, name}`、`complete` `{files_moved}`、
 * `error` `{error}`。`complete` 只带 `files_moved`（上游读的就是这个键），
 * 额外字段一律不加。
 *
 * 事务性：逐条「先复制字节、再改库、最后删旧字节」。任何一条失败都立刻
 * `error` 并停止 —— 目录搬家改一半比直接失败更难收拾，而回到原状只需要
 * 用户重试（已搬的条目会因为目标已存在而被跳过）。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  let body: Record<string, unknown>;
  try {
    assertSameOrigin(req);
    body = await readJsonObject(req, BODY_LIMIT);
  } catch {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const sourceProjectId = stringField(body, "source_project_id", "sourceProjectId");
  const destProjectId = stringField(body, "dest_project_id", "destProjectId");
  const folderName = stringField(body, "folder_name", "folderName");
  if (!sourceProjectId || !destProjectId) {
    return NextResponse.json({ error: "project_id_required" }, { status: 400 });
  }
  const nameCheck = parseFolderName(folderName);
  if (!nameCheck.ok) return NextResponse.json({ error: nameCheck.error }, { status: 400 });
  const sourcePrefix = parseTreePrefix(stringField(body, "source_path", "sourcePath"));
  const destPrefix = parseTreePrefix(stringField(body, "dest_path", "destPath"));
  if (!sourcePrefix.ok) return NextResponse.json({ error: sourcePrefix.error }, { status: 400 });
  if (!destPrefix.ok) return NextResponse.json({ error: destPrefix.error }, { status: 400 });

  try {
    // 读写两侧都要过项目权限：源只读就搬不动，目标只读就落不下。
    await requireWritableProject(userId, sourceProjectId);
    await requireWritableProject(userId, destProjectId);
  } catch (error) {
    const status = (error as { status?: number }).status ?? 403;
    const code = (error as { code?: string }).code ?? "project_not_writable";
    return NextResponse.json({ error: code, code }, { status });
  }

  const sourceRoot = [userId, sourceProjectId, ...sourcePrefix.segments, nameCheck.name].join("/");
  const destRoot = [userId, destProjectId, ...destPrefix.segments, nameCheck.name].join("/");

  const rows = await prisma.projectFile.findMany({
    where: {
      OR: [{ relPath: { startsWith: `${sourceRoot}/` } }, { relPath: sourceRoot }],
    },
    select: { id: true, relPath: true, kind: true, projectId: true },
    take: MAX_MOVE_ROWS + 1,
  });
  if (rows.length > MAX_MOVE_ROWS) {
    return NextResponse.json({ error: "too_many_rows", code: "too_many_rows" }, { status: 413 });
  }
  if (!rows.length) return NextResponse.json({ error: "folder_not_found", code: "folder_not_found" }, { status: 404 });
  // 只搬源项目里的行：`startsWith` 是字符串前缀，理论上可能命中别的项目
  // （同一个 userId 下的另一棵子树），必须再确认一次。
  const movable = rows.filter((row) => row.projectId === sourceProjectId);
  if (!movable.length) return NextResponse.json({ error: "folder_not_found" }, { status: 404 });

  // 路径计算先做完再开流：条数不对要回 4xx，而不是开了流才发现没东西可搬。
  // `idOf` 让每一步仍能精确命中原始行 —— 只按 relPath 改库会在同名不同项目
  // 的行上改错对象（`updateMany` 不会因为命中多行而报错）。
  const idOf = new Map(movable.map((row) => [row.relPath.replace(/\\/g, "/"), row.id]));
  const steps = planFolderMove({ sourceRoot, destRoot, rows: movable })
    .map((step) => ({ ...step, id: idOf.get(step.from) ?? "" }))
    .filter((step) => step.id !== "");

  const stream = sseStream({
    timeoutMs: IDLE_TIMEOUT_MS,
    run: async (sse) => {
      sse.send("open", { total: steps.length });
      let moved = 0;
      try {
        for (const step of steps) {
          if (sse.closed) break;
          const rest = step.from === sourceRoot ? "" : step.from.slice(sourceRoot.length + 1);
          if (step.kind !== "folder") {
            const from = blobPath(step.from.split("/"));
            const to = blobPath(step.to.split("/"));
            await mkdir(dirname(to), { recursive: true });
            try {
              // 先复制再改库：改库失败最多留一份多余副本，反过来会丢字节。
              await copyFile(from, to);
              await prisma.projectFile.updateMany({
                where: { id: step.id, projectId: sourceProjectId },
                data: { relPath: step.to, projectId: destProjectId },
              });
            } catch (error) {
              await rm(to, { force: true }).catch(() => undefined);
              throw error;
            }
            // 旧副本删不掉不算失败：库已经指向新位置，孤儿字节留给清理脚本。
            await rm(from, { force: true }).catch(() => undefined);
          } else {
            await prisma.projectFile.updateMany({
              where: { id: step.id, projectId: sourceProjectId },
              data: { relPath: step.to, projectId: destProjectId },
            });
          }
          moved += 1;
          sse.send("progress", { moved, total: steps.length, name: rest || nameCheck.name });
        }
        sse.send("complete", { files_moved: moved });
      } catch (error) {
        console.error("folder_move_stream_failed", { type: error instanceof Error ? error.name : typeof error });
        sse.send("error", { error: "move_failed" });
      }
    },
  });

  return new Response(stream, { status: 200, headers: SSE_HEADERS });
}
