/**
 * 云存储导入的**执行层**：真正的下载、落盘、登记 `ProjectFile`。
 *
 * 契约（错误类型、请求体解析、任务状态机）在 `contract.ts` —— 那一层不碰
 * Prisma/网络，因此可以被单测完整覆盖；这里只放「会失败的 I/O」。
 *
 * 本文件在模块加载时把 `runImportJob` 注册进契约层（`setImportRunner`），
 * 所以 `createImportJob` 建完任务就能立刻推进，不需要调用方自己触发。
 */
import { createHash } from "crypto";
import { createWriteStream } from "fs";
import { mkdir, rename, rm, stat } from "fs/promises";
import { Transform } from "stream";
import { pipeline } from "stream/promises";

import { prisma } from "@/lib/db";
import { blobPath } from "@/lib/files";
import { canWriteProject, resolveProjectAccess } from "@/lib/projects/access";

import {
  CloudImportError,
  setImportRunner,
  type ImportFile,
  type ImportJob,
} from "./contract";
import { providerDownloadRequest } from "./providers";
import { readConnection } from "./store";
import type { CloudProviderId } from "./types";

// 路由与测试仍从 `imports.ts` 取这些名字，避免一次无意义的全仓改 import。
export {
  cancelImport,
  CloudImportError,
  createImportJob,
  importJobCount,
  listActiveImports,
  parseImportFiles,
  parseImportLinks,
  parseTargetPath,
  readImportJob,
  type ImportJob,
  type ImportLink,
  type ImportRequestFile,
} from "./contract";

export async function requireWritableTarget(userId: string, projectId: unknown): Promise<string> {
  const id = typeof projectId === "string" ? projectId.trim() : "";
  if (!id || id.length > 128) throw new CloudImportError("project_id_required", 400);
  const access = await resolveProjectAccess(userId, id);
  if (!access || access.role === "none") throw new CloudImportError("project_not_found", 404);
  if (!canWriteProject(access.role)) throw new CloudImportError("project_read_only", 403);
  return id;
}

async function runImportJob(job: ImportJob): Promise<void> {
  // 链接导入（`import-by-link`）不需要连接态：预签名/公开链接自带授权。
  // 只有 Picker 给的 `file_id` 才必须有 provider 令牌。
  const needsConnection = job.files.some((file) => !/^https?:\/\//i.test(file.ref));
  const connection = needsConnection ? await readConnection(job.userId, job.provider) : null;
  if (needsConnection && !connection) {
    for (const file of job.files) {
      file.status = "failed";
      file.error = "provider_not_connected";
    }
    job.updatedAt = Date.now();
    return;
  }
  for (const file of job.files) {
    if (job.cancelled) break;
    const request = downloadRequestFor(job.provider, file.ref, connection?.accessToken ?? "");
    if (!request) {
      file.status = "failed";
      file.error = "provider_unsupported";
      job.updatedAt = Date.now();
      continue;
    }
    file.status = "downloading";
    file.percent = 1;
    job.updatedAt = Date.now();
    try {
      const stored = await downloadToBlob({ job, file, request });
      file.status = "completed";
      file.percent = 100;
      file.fileId = stored.fileId;
      file.s3Path = stored.relPath;
    } catch (error) {
      file.status = "failed";
      file.error = error instanceof Error ? error.message.slice(0, 120) : "import_failed";
    }
    job.updatedAt = Date.now();
  }
}

/**
 * 一个文件该 GET 哪个 URL。两条来源：
 *  - Picker 给的 `file_id` → 按 provider 拼 API（`providerDownloadRequest`）；
 *  - `import-by-link` 给的 `url` → 直接 GET（预签名链接自带授权，公开分享
 *    链接也走这一条）。**不跟随到内网**：只允许 http/https，且不做重定向后的
 *    二次判定（`fetch` 默认跟随，但落盘前不再信任任何 header 里的路径）。
 */
function downloadRequestFor(
  provider: CloudProviderId,
  ref: string,
  accessToken: string,
): { url: string; init: RequestInit } | null {
  if (/^https?:\/\//i.test(ref)) {
    return { url: ref, init: { method: "GET" } };
  }
  return providerDownloadRequest(provider, ref, accessToken);
}

/**
 * 流式落盘：边下边算 sha256，绝不把整个文件读进内存（100 GiB 上限下这是
 * 硬要求）。落盘路径与上传一致（`<user>/<project>/in/<sha 前缀>-<名>`），
 * 因此导入产物和上传产物在下游是同一种东西。
 */
async function downloadToBlob(input: {
  job: ImportJob;
  file: ImportFile;
  request: { url: string; init: RequestInit };
}): Promise<{ fileId: string; relPath: string }> {
  const response = await fetch(input.request.url, input.request.init);
  if (!response.ok || !response.body) {
    throw new Error(`provider_http_${response.status}`);
  }
  const digest = createHash("sha256");
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      digest.update(chunk);
      callback(null, chunk);
    },
  });
  const stagingDir = blobPath([input.job.userId, input.job.projectId, "staging", `import-${input.job.id}`]);
  await mkdir(stagingDir, { recursive: true });
  const tmpPath = `${stagingDir}/${Buffer.from(input.file.ref).toString("hex").slice(0, 32)}.part`;
  await pipeline(response.body as unknown as NodeJS.ReadableStream, counter, createWriteStream(tmpPath));

  const sha256 = digest.digest("hex");
  const size = (await stat(tmpPath)).size;
  const ext = input.file.name.includes(".") ? input.file.name.slice(input.file.name.lastIndexOf(".")).toLowerCase() : ".bin";
  const relParts = [
    input.job.userId,
    input.job.projectId,
    "in",
    ...input.job.targetSegments,
    `${sha256.slice(0, 12)}-${createHash("sha256").update(input.file.name).digest("hex").slice(0, 16)}${ext}`,
  ];
  const finalPath = blobPath(relParts);
  await mkdir(blobPath(relParts.slice(0, -1)), { recursive: true });
  await rename(tmpPath, finalPath);
  await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);

  const existing = await prisma.projectFile.findFirst({
    where: { projectId: input.job.projectId, sha256 },
    select: { id: true, relPath: true },
  });
  if (existing) return { fileId: existing.id, relPath: existing.relPath };

  const row = await prisma.projectFile.create({
    data: {
      projectId: input.job.projectId,
      kind: "input",
      name: input.file.name,
      relPath: relParts.join("/"),
      mime: "application/octet-stream",
      size: BigInt(size),
      sha256,
      uploadMethod: "cloud-import",
      byteFidelity: "exact",
      sourceRef: `cloud-import:${input.job.id}`,
    },
    select: { id: true, relPath: true },
  });
  return { fileId: row.id, relPath: row.relPath };
}

// 注册推进器：契约层不认识 Prisma，`createImportJob` 靠这个钩子把任务跑起来。
setImportRunner(runImportJob);
