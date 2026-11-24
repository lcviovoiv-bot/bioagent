/**
 * 文件跨项目搬移 —— 与上游 `POST /v2/files/move-to-path {s3_key, dest_project_id, dest_path}`
 * 同语义：一次服务端搬迁，不是「下载再上传」。
 *
 * 现状与边界：
 *  - 本模块只处理文件（`kind !== "folder"`）。上游把文件夹与结果集放在两条 SSE
 *    （`/v2/files/folders/move/stream`、`/v2/files/results/copy-to-uploads/stream`），
 *    带 `startMove/completeMove/failMove` 进度状态机；我方还没有流式进度面，
 *    因此文件夹搬移显式拒绝（`folder_move_requires_stream`），不装作成功。
 *  - 归属判定沿用现有口径：源文件与目标项目都必须属于当前用户。成员可见性
 *    （`ProjectMember` / workspace access）尚未落地，等那层接线时改这一处即可。
 *  - relPath 的第一段是 userId、第二段是 projectId（见 `publishedRelPath`、
 *    `/api/files/folder`、本文件目标路径构造）；跨项目必须同时改前缀与 blob 位置，
 *    只改 `projectId` 会让下载面按旧前缀找不到字节。
 */
import { copyFile, mkdir, rm, stat } from "fs/promises";
import { basename, dirname } from "path";
import { prisma } from "@/lib/db";
import { blobPath } from "@/lib/files";

export class CrossProjectMoveError extends Error {
  constructor(
    public code: string,
    public status: number,
  ) {
    super(code);
    this.name = "CrossProjectMoveError";
  }
}

export type CrossProjectMoveInput = {
  userId: string;
  fileId: string;
  destProjectId: string;
  /** 目标项目内的文件夹行 id；省略表示落到目标项目根。 */
  destFolderId?: string;
};

export type CrossProjectMoveResult = {
  ok: true;
  fileId: string;
  fromProjectId: string;
  destProjectId: string;
  relPath: string;
  moved: boolean;
};

/** 目标 relPath：`<user>/<project>[/folders/<folderId>]/<basename>`。 */
export function crossProjectRelPath(input: {
  userId: string;
  destProjectId: string;
  destFolderId?: string;
  name: string;
}): string {
  const parts = [input.userId, input.destProjectId];
  if (input.destFolderId) parts.push("folders", input.destFolderId);
  parts.push(input.name);
  return parts.join("/");
}

async function existsAsFile(relPath: string): Promise<boolean> {
  try {
    return (await stat(blobPath(relPath.split("/")))).isFile();
  } catch {
    return false;
  }
}

export async function moveProjectFile(
  input: CrossProjectMoveInput,
  db: Pick<typeof prisma, "projectFile" | "project"> = prisma,
): Promise<CrossProjectMoveResult> {
  const file = await db.projectFile.findFirst({
    where: { id: input.fileId, project: { userId: input.userId } },
    include: { project: { select: { id: true } } },
  });
  if (!file) throw new CrossProjectMoveError("file_not_found", 404);
  if (file.kind === "folder") throw new CrossProjectMoveError("folder_move_requires_stream", 400);

  const dest = await db.project.findFirst({
    where: { id: input.destProjectId, userId: input.userId },
    select: { id: true },
  });
  if (!dest) throw new CrossProjectMoveError("dest_project_not_found", 404);

  if (input.destFolderId) {
    const folder = await db.projectFile.findFirst({
      where: { id: input.destFolderId, projectId: dest.id, kind: "folder" },
      select: { id: true },
    });
    if (!folder) throw new CrossProjectMoveError("dest_folder_not_found", 404);
  }

  const relPath = crossProjectRelPath({
    userId: input.userId,
    destProjectId: dest.id,
    destFolderId: input.destFolderId,
    name: basename(file.relPath),
  });

  const fromProjectId = file.projectId;
  if (relPath === file.relPath && fromProjectId === dest.id) {
    return { ok: true, fileId: file.id, fromProjectId, destProjectId: dest.id, relPath, moved: false };
  }

  // 冲突先判再搬：同项目换目录时 relPath 可能不变，但跨项目同名文件不能覆盖。
  const clash = await db.projectFile.findFirst({
    where: { projectId: dest.id, relPath, NOT: { id: file.id } },
    select: { id: true },
  });
  if (clash || (await existsAsFile(relPath))) {
    throw new CrossProjectMoveError("dest_conflict", 409);
  }

  const source = blobPath(file.relPath.split("/"));
  const target = blobPath(relPath.split("/"));
  await mkdir(dirname(target), { recursive: true });
  try {
    // 先复制再改库：改库失败最多留一份多余副本，反过来会丢字节。
    await copyFile(source, target);
    await db.projectFile.update({ where: { id: file.id }, data: { projectId: dest.id, relPath } });
  } catch (error) {
    await rm(target, { force: true }).catch(() => undefined);
    throw error;
  }
  // 旧副本删不掉不算失败：库已经指向新位置，孤儿字节留给清理脚本。
  if (source !== target) await rm(source, { force: true }).catch(() => undefined);

  return { ok: true, fileId: file.id, fromProjectId, destProjectId: dest.id, relPath, moved: true };
}
