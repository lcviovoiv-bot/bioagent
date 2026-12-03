/**
 * `POST /api/files/upload/batch` 的服务端契约层。
 *
 * 对齐 `INV-03` §E1-5 的 zod schema：
 * `{files:[{file_id, filename, s3_path, upload_type, upload_url?, upload_fields?,
 * upload_id?, part_size?}], expires_at}`。
 *
 * 三条硬约束（照抄上游、不许改形状）：
 *  1. **`part_size` 由服务端下发**，客户端不设常量。上游的 `strategy.ts`
 *     把 8MB/64MB 写死在前端模块里，换个存储后端就得改前端 —— 这里把
 *     决策收进 `planPartSize()`，`strategy.ts` 退化为兜底常量。
 *  2. `upload_type` 只有 `simple` / `multipart` 两个值，由**体积**决定，
 *     客户端只读结果。`simple` 走既有 `POST /api/files` 表单直传，
 *     `multipart` 走 `uploads` 会话三段式（`part-urls` → `part` → `complete`）。
 *  3. 响应里绝不出现 `presigned_url` / `chunk_size` / `total_parts` 这类
 *     上游没有的字段名：前端按上游 schema 做 zod 校验，多一个未知键就会
 *     整包失败。
 */
import { createHash } from "node:crypto";
import { extname } from "node:path";

import { prisma } from "@/lib/db";
import {
  initUploadSession,
  multipartMaxBytes,
  ownedUploadProject,
  UploadError,
  uploadMaxBytes,
} from "@/lib/uploads/session";
import { DIRECT_MAX_BYTES } from "@/lib/uploads/strategy";

/** 单次批量最多多少个文件。上游前端常量是 100（`INV-03` §E1-6）。 */
export const MAX_BATCH_FILES = 100;

/** S3 分片的物理边界：5 GiB 单片上限、10000 片上限。 */
const MAX_S3_PART_BYTES = 5 * 1024 ** 3;
const MAX_PARTS = 10_000;
/** 低于 8MB 的分片会让 10000 片的边界先于体积触顶，得不偿失。 */
const MIN_PART_BYTES = 8 * 1024 * 1024;
/** 单次预签名的有效期（上游 S3 侧是 1h 量级）。 */
export const BATCH_TTL_MS = 6 * 60 * 60 * 1000;

export type BatchFileInput = { filename: string; size: number; mime_type?: string };

export type BatchFileEntry = {
  file_id: string;
  filename: string;
  s3_path: string;
  upload_type: "simple" | "multipart";
  upload_url?: string;
  upload_fields?: Record<string, string>;
  upload_id?: string;
  part_size?: number;
};

export type BatchResponse = { files: BatchFileEntry[]; expires_at: string };

const UNSAFE_NAME = /[\/\\\u0000-\u001f\u007f]/;

/** 文件名只做「能不能落盘」的判定，不做类型白名单（上游 accept 是通配）。 */
export function parseBatchFile(raw: unknown): BatchFileInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new UploadError("invalid_files", 400);
  const record = raw as Record<string, unknown>;
  const filename = typeof record.filename === "string" ? record.filename.trim() : "";
  if (!filename || filename.length > 1024 || UNSAFE_NAME.test(filename) || filename === "." || filename === "..") {
    throw new UploadError("invalid_filename", 400);
  }
  const size = typeof record.size === "string" ? Number(record.size) : record.size;
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size <= 0) {
    throw new UploadError("invalid_size", 400);
  }
  const mime = typeof record.mime_type === "string" && record.mime_type ? record.mime_type.slice(0, 255) : undefined;
  return { filename, size, mime_type: mime };
}

/**
 * 解析 `files[]`。空数组直接 400：上游前端在 `files.length===0` 时压根不发
 * 请求，能到这里说明调用方拼错了 body，报错比返回空 `files` 更有用。
 */
export function parseBatchFiles(input: unknown): BatchFileInput[] {
  if (!Array.isArray(input) || input.length === 0) throw new UploadError("files_required", 400);
  if (input.length > MAX_BATCH_FILES) throw new UploadError("too_many_files", 413);
  return input.map(parseBatchFile);
}

/**
 * 服务端分片大小。
 *
 * 取「8MB」与「体积/10000 上取整到 8MB 倍数」的较大者，再夹在 S3 的
 * 5GiB 单片上限内。这样：
 *  - 1GB 文件 → 8MB × 128 片（并发 5 路，客户端 26 个来回，可接受）
 *  - 5TB 文件 → 片数恰好不超过 10000，不会触顶 S3 的 parts 限制
 *
 * 上游 `part_size` 的真实取值属未知（`INV-03` §3 #1），这里给出**可推导**
 * 的规则而不是拍一个常数：任何体积都满足 S3 multipart 的硬约束。
 */
export function planPartSize(sizeBytes: number): number {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) throw new UploadError("invalid_size", 400);
  const needed = Math.ceil(sizeBytes / MAX_PARTS);
  const rounded = Math.ceil(needed / MIN_PART_BYTES) * MIN_PART_BYTES;
  return Math.min(MAX_S3_PART_BYTES, Math.max(MIN_PART_BYTES, rounded));
}

export function planUploadType(sizeBytes: number): "simple" | "multipart" {
  return sizeBytes <= DIRECT_MAX_BYTES ? "simple" : "multipart";
}

/**
 * 幂等键 → 稳定的上传会话 id。
 *
 * 没有加列（`UploadSession` 不在本分支的改动范围），但 `id` 是主键，
 * 用 `sha256(userId|key|index)` 派生即可获得「同一个 key 重复提交必得同一个
 * 会话」的语义：客户端断网重发 `upload/batch` 不会产生两份 staging 目录，
 * 也不会让已传分片变成孤儿。`index` 让一次批量里的多个文件各自稳定。
 */
export function deterministicUploadId(userId: string, idempotencyKey: string, index: number): string {
  const digest = createHash("sha256").update(`${userId}|${idempotencyKey}|${index}`).digest("hex");
  return `upl_${digest.slice(0, 24)}`;
}

function storedName(uploadId: string, filename: string): string {
  const ext = extname(filename).toLowerCase() || ".bin";
  return `${uploadId}${ext}`;
}

/**
 * 单个文件 → DTO 条目。
 *
 * `s3_path` 用 `<userId>/<projectId>/in/<stored>`：这是 `assembleParts`
 * 真正落盘的位置（`session.ts` @312），不是「预期」，所以客户端拿它做
 * 展示/续传键都是准的。
 */
function entryOf(input: {
  userId: string;
  projectId: string;
  uploadId: string;
  filename: string;
  size: number;
  method: string;
  partSize: number;
}): BatchFileEntry {
  const s3Path = `${input.userId}/${input.projectId}/in/${storedName(input.uploadId, input.filename)}`;
  if (input.method === "direct") {
    // 直传走既有表单接口：客户端拿到的是「往哪 POST + 带哪些字段」，
    // 与 S3 的 `upload_url/upload_fields` 二元组同构。
    return {
      file_id: input.uploadId,
      filename: input.filename,
      s3_path: s3Path,
      upload_type: "simple",
      upload_url: "/api/files",
      upload_fields: { projectId: input.projectId, preserveBytes: "1" },
    };
  }
  return {
    file_id: input.uploadId,
    filename: input.filename,
    s3_path: s3Path,
    upload_type: "multipart",
    upload_id: input.uploadId,
    part_size: input.partSize,
  };
}

export type CreateBatchInput = {
  userId: string;
  files: BatchFileInput[];
  projectId?: string;
  /** 落盘目录：本期只支持项目根与 `in/`（`UploadSession` 尚无 basePath 列）。 */
  basePath?: string;
  idempotencyKey?: string;
};

/**
 * 建/复用上传会话并返回批次 DTO。全部文件共用一个 `expires_at`
 * （上游是一次请求一个批次，不是一个文件一个过期时间）。
 */
export async function createUploadBatch(input: CreateBatchInput): Promise<BatchResponse & { projectId: string }> {
  const base = (input.basePath ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (base && base !== "in") throw new UploadError("unsupported_base_path", 400);

  const directLimit = uploadMaxBytes();
  const multipartLimit = multipartMaxBytes();
  for (const file of input.files) {
    // 提前判一遍，避免「建了 100 个会话之后在第 100 个文件上 413」。
    const limit = file.size <= DIRECT_MAX_BYTES ? directLimit : multipartLimit;
    if (file.size > limit) throw new UploadError("file_too_large", 413);
  }

  const project = await ownedUploadProject(input.userId, input.projectId);
  const entries: BatchFileEntry[] = [];

  for (const [index, file] of input.files.entries()) {
    const replayId = input.idempotencyKey ? deterministicUploadId(input.userId, input.idempotencyKey, index) : undefined;
    if (replayId) {
      const existing = await prisma.uploadSession.findUnique({ where: { id: replayId } });
      if (existing && existing.userId === input.userId && existing.name === file.filename) {
        entries.push(
          entryOf({
            userId: input.userId,
            projectId: existing.projectId,
            uploadId: existing.id,
            filename: existing.name,
            size: Number(existing.sizeBytes),
            method: existing.method,
            partSize: existing.partSize,
          }),
        );
        continue;
      }
    }

    // 同一 idempotency_key 并发重发时，两个请求都可能走到这里；主键冲突
    // 说明另一个请求先建好了会话 —— 直接复用它的，不算失败。
    let session: Awaited<ReturnType<typeof initUploadSession>>["session"];
    let strategy: Awaited<ReturnType<typeof initUploadSession>>["strategy"];
    try {
      ({ session, strategy } = await initUploadSession({
        userId: input.userId,
        name: file.filename,
        sizeBytes: file.size,
        mime: file.mime_type,
        projectId: project.id,
        id: replayId,
      }));
    } catch (error) {
      if (!replayId || (error as { code?: string })?.code !== "P2002") throw error;
      const raced = await prisma.uploadSession.findUnique({ where: { id: replayId } });
      if (!raced || raced.userId !== input.userId) throw error;
      entries.push(
        entryOf({
          userId: input.userId,
          projectId: raced.projectId,
          uploadId: raced.id,
          filename: raced.name,
          size: Number(raced.sizeBytes),
          method: raced.method,
          partSize: raced.partSize,
        }),
      );
      continue;
    }

    // 服务端分片策略与 `chooseUploadStrategy` 可能不同（后者按 50MB/5GB
    // 两档固定 8MB/64MB）。批量通道一律以 `planPartSize` 为准。
    let partSize = strategy.partSize;
    let partCount = strategy.partCount;
    if (strategy.method !== "direct") {
      partSize = planPartSize(file.size);
      partCount = Math.ceil(file.size / partSize);
      if (partSize !== session.partSize || partCount !== session.partCount) {
        await prisma.uploadSession.update({ where: { id: session.id }, data: { partSize, partCount } });
      }
    }

    entries.push(
      entryOf({
        userId: input.userId,
        projectId: session.projectId,
        uploadId: session.id,
        filename: session.name,
        size: file.size,
        method: strategy.method,
        partSize,
      }),
    );
  }

  return {
    files: entries,
    expires_at: new Date(Date.now() + BATCH_TTL_MS).toISOString(),
    projectId: project.id,
  };
}
