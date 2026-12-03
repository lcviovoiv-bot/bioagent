/**
 * 结果集复制到 uploads —— 对应上游
 * `POST /v2/files/results/copy-to-uploads/stream`（上游是 SSE 进度流，
 * 我方先做同步端点；账本记 partial，不假装有流）。
 *
 * 语义：
 *  - **复制不是移动**：`AgentArtifact` 与 `.data/agent-artifacts` 原样保留，
 *    这里只额外写一份 `ProjectFile` + blob 到 `<user>/<project>/in/`。
 *  - **重名**：目标目录里已有同名行时，同字节 → `skipped`（幂等），
 *    不同字节 → 该文件进 `failed[]`，码 `dest_conflict`，既有文件一字节不动。
 *    不覆盖、不加后缀：加了后缀下一次调用会再造一份，幂等就没了。
 *  - **部分失败**：单个产物读不出来（存储丢失 / 完整性校验失败 / 重名）只进
 *    `failed[]`，其余继续；整体 `ok = failed.length === 0`，绝不静默成功。
 *  - **幂等**：目标 relPath 由内容 + 文件名派生，重复调用只会命中
 *    「同名同字节」分支，不产生重复行。
 */
import { createHash } from "node:crypto";
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, extname } from "node:path";

import { ArtifactStorageError, resolveRunArtifactBytes } from "@/lib/agent/runtime/artifact-storage";
import { prisma } from "@/lib/db";
import { blobPath, inferInputKind } from "@/lib/files";

export type ResultCopyFailure = { name: string; code: string };

export type ResultCopyResult = {
  ok: boolean;
  runId: string;
  projectId: string;
  /** 目标目录（相对 blob 根），如 `<user>/<project>/in/runs/42`。 */
  destDir: string;
  total: number;
  copied: string[];
  skipped: string[];
  failed: ResultCopyFailure[];
};

export class ResultCopyError extends Error {
  constructor(
    public code: string,
    public status: 400 | 404 | 409,
  ) {
    super(code);
    this.name = "ResultCopyError";
  }
}

const MAX_PATH_DEPTH = 8;
const MAX_SEGMENT = 64;

/** 文件名只保留一段，且不能是 `.` / `..`；artifact 的名字在入库时已净化过一次。 */
export function safeCopyName(raw: string, fallback = "result"): string {
  const base = basename(String(raw ?? "").replace(/\\/g, "/")).trim();
  const safe = base
    .replace(/[\u0000-\u001f\u007f/\\]/g, "_")
    .replace(/^[.]+/, "")
    .replace(/[. ]+$/g, "")
    .slice(0, 180);
  return safe || fallback;
}

/**
 * `dest_path` 是 `in/` 下的相对子目录。拒绝绝对路径、`.`/`..`、反斜杠与
 * 控制字符；返回规范化后的分段（空数组 = `in/` 根）。
 */
export function parseDestPath(raw: unknown): string[] {
  if (raw === undefined || raw === null || raw === "") return [];
  if (typeof raw !== "string") throw new ResultCopyError("invalid_dest_path", 400);
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return [];
  const parts = trimmed.split("/");
  if (parts.length > MAX_PATH_DEPTH) throw new ResultCopyError("invalid_dest_path", 400);
  for (const part of parts) {
    if (!part || part === "." || part === ".." || part.length > MAX_SEGMENT) {
      throw new ResultCopyError("invalid_dest_path", 400);
    }
    if (/[\u0000-\u001f\u007f\\]/.test(part)) throw new ResultCopyError("invalid_dest_path", 400);
  }
  return parts;
}

export function resultCopyDir(input: {
  userId: string;
  projectId: string;
  segments?: string[];
}): string {
  return [input.userId, input.projectId, "in", ...(input.segments ?? [])].join("/");
}

async function blobExists(relPath: string): Promise<boolean> {
  try {
    return (await lstat(blobPath(relPath.split("/")))).isFile();
  } catch {
    return false;
  }
}

async function writeBlob(relPath: string, bytes: Buffer): Promise<void> {
  const full = blobPath(relPath.split("/"));
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, bytes);
}

function failureCode(error: unknown): string {
  if (error instanceof ArtifactStorageError) return error.code;
  return "result_copy_failed";
}

export type CopyRunResultsInput = {
  /** blob 前缀里的用户；与上传一致，用调用方，而不是项目 owner。 */
  userId: string;
  runId: string;
  destProjectId: string;
  /** `in/` 下的子目录分段（已由 parseDestPath 校验）。 */
  destSegments?: string[];
  /** 只复制指定产物（可选）。 */
  artifactIds?: string[];
};

/**
 * 把一个 run 的产物复制进目标项目的 `in/`。不抛「部分失败」——那些进
 * `failed[]`；只有「没有可复制的产物」这种整体前提不成立才抛。
 */
export async function copyRunResultsToUploads(input: CopyRunResultsInput): Promise<ResultCopyResult> {
  const artifacts = await prisma.agentArtifact.findMany({
    where: {
      runId: input.runId,
      ...(input.artifactIds?.length ? { id: { in: input.artifactIds } } : {}),
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, name: true, uri: true, mediaType: true, sizeBytes: true, sha256: true },
  });
  if (!artifacts.length) throw new ResultCopyError("result_set_not_found", 404);

  const destDir = resultCopyDir({
    userId: input.userId,
    projectId: input.destProjectId,
    segments: input.destSegments,
  });
  const result: ResultCopyResult = {
    ok: true,
    runId: input.runId,
    projectId: input.destProjectId,
    destDir,
    total: artifacts.length,
    copied: [],
    skipped: [],
    failed: [],
  };

  for (const [index, artifact] of artifacts.entries()) {
    const name = safeCopyName(artifact.name, `result-${index + 1}`);
    let bytes: Buffer;
    try {
      bytes = await resolveRunArtifactBytes({
        runId: input.runId,
        uri: artifact.uri,
        sha256: artifact.sha256,
        sizeBytes: artifact.sizeBytes,
      });
    } catch (error) {
      result.failed.push({ name, code: failureCode(error) });
      continue;
    }

    const digest = createHash("sha256").update(bytes).digest("hex");
    // 同名判定按「目标目录 + 展示名」，与上传侧一致（上传的落盘名是散列，
    // 用户看到的是 name，重名判断必须跟着 name 走）。
    const candidates = await prisma.projectFile.findMany({
      where: { projectId: input.destProjectId, name, relPath: { startsWith: destDir + "/" } },
      select: { id: true, relPath: true, sha256: true },
    });
    const sameName = candidates.find((row) => row.relPath.slice(0, row.relPath.lastIndexOf("/")) === destDir);

    if (sameName && sameName.sha256 === digest) {
      // 幂等命中；顺手修复丢失的字节，但不新建行。
      if (!(await blobExists(sameName.relPath))) await writeBlob(sameName.relPath, bytes);
      result.skipped.push(name);
      continue;
    }
    if (sameName) {
      result.failed.push({ name, code: "dest_conflict" });
      continue;
    }

    const ext = extname(name).toLowerCase();
    const stored = digest.slice(0, 12) + "-" + createHash("sha256").update(name).digest("hex").slice(0, 16) + (ext || ".bin");
    const relPath = `${destDir}/${stored}`;
    try {
      await writeBlob(relPath, bytes);
      await prisma.projectFile.create({
        data: {
          projectId: input.destProjectId,
          kind: inferInputKind(name),
          name,
          relPath,
          mime: artifact.mediaType?.trim() || "application/octet-stream",
          size: BigInt(bytes.byteLength),
          sha256: digest,
          uploadMethod: "copy",
          byteFidelity: "exact",
          sourceRef: `copy-of:${artifact.id}`,
        },
      });
      result.copied.push(name);
    } catch (error) {
      result.failed.push({ name, code: failureCode(error) });
    }
  }

  result.ok = result.failed.length === 0;
  return result;
}
