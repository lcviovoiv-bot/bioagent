/**
 * 分片契约的服务端实现：`part-urls` / `abort` / `complete`。
 *
 * 三个端点共用一套所有权判定（`session.userId === userId`），并复用既有的
 * `putUploadPart` / `completeUploadSession`，所以批量通道和老的
 * `/api/uploads/*` 三段式写的是同一份 staging 目录、同一张
 * `UploadSession.receivedJson` —— 两条路径可以互相续传，不需要迁移。
 */
import { rm } from "node:fs/promises";

import { prisma } from "@/lib/db";
import { blobPath } from "@/lib/files";
import { completeUploadSession, UploadError } from "@/lib/uploads/session";
import { partUrl, PART_TOKEN_TTL_MS, signPartToken } from "@/lib/uploads/tokens";

/** 一次最多签发多少条分片 URL。上游按窗口 5 片取，这里放宽到 100 仍可控。 */
export const MAX_PART_URLS = 100;

export type IssuedPart = { part_number: number; url: string; expires_at: string };

/**
 * `part_numbers` 的解析。去重 + 排序 + 越界判定都放这里：
 * 上游 `EW({partNumbers:[a]})` 只传一个数，但批量窗口会传 5 个，
 * 两种都接受。越界必须报 400 而不是静默过滤 —— 静默过滤会让客户端以为
 * 那一批 URL 都拿到了，然后在 PUT 时卡在「没有 URL」。
 */
export function parsePartNumbers(input: unknown, partCount: number): number[] {
  if (!Array.isArray(input) || input.length === 0) throw new UploadError("part_numbers_required", 400);
  if (input.length > MAX_PART_URLS) throw new UploadError("too_many_parts", 400);
  const seen = new Set<number>();
  for (const raw of input) {
    const value = typeof raw === "string" ? Number(raw) : raw;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw new UploadError("invalid_part_number", 400);
    if (value >= partCount) throw new UploadError("part_number_out_of_range", 400);
    seen.add(value);
  }
  return [...seen].sort((a, b) => a - b);
}

/** `upload_id` 与 `file_id` 两个名字都收：上游两处都有，客户端可能只带一个。 */
export function resolveUploadId(body: Record<string, unknown>): string {
  const raw = [body.upload_id, body.uploadId, body.file_id, body.fileId].find(
    (value) => typeof value === "string" && value.trim().length > 0,
  );
  if (typeof raw !== "string" || raw.length > 128) throw new UploadError("upload_id_required", 400);
  return raw.trim();
}

async function ownedSession(userId: string, uploadId: string) {
  const session = await prisma.uploadSession.findUnique({ where: { id: uploadId } });
  // 别人的会话一律 404：不通过 403 泄露「这个 id 存在」。
  if (!session || session.userId !== userId) throw new UploadError("upload_not_found", 404);
  return session;
}

/**
 * 签发分片 URL。
 *
 * 令牌绑定 (userId, uploadId, partNumber, expiresAt)，所以：
 *  - 换分片号验不过（不能拿 0 片的 URL 覆盖 5 片）；
 *  - 过期后回 410，客户端据此重取（`transfer.ts` 的 `resign` 分支）。
 */
export async function issuePartUrls(input: {
  userId: string;
  uploadId: string;
  partNumbers: number[];
}): Promise<{ upload_id: string; part_size: number; expires_at: string; parts: IssuedPart[] }> {
  const session = await ownedSession(input.userId, input.uploadId);
  if (session.method === "direct") throw new UploadError("upload_is_simple", 400);
  if (session.status === "completed") throw new UploadError("upload_already_completed", 409);
  if (session.status === "aborted") throw new UploadError("upload_aborted", 410);

  const partNumbers = parsePartNumbers(input.partNumbers, session.partCount);
  const expiresAt = Date.now() + PART_TOKEN_TTL_MS;
  const parts = partNumbers.map((partNumber) => ({
    part_number: partNumber,
    url: partUrl(signPartToken({ userId: input.userId, uploadId: session.id, partNumber, expiresAt })),
    expires_at: new Date(expiresAt).toISOString(),
  }));
  return {
    upload_id: session.id,
    part_size: session.partSize,
    expires_at: new Date(expiresAt).toISOString(),
    parts,
  };
}

/**
 * 中止：删 staging 目录并把会话标记 `aborted`。
 *
 * 不删行，理由与上游 `abort` 不删 S3 upload 记录一致：留下痕迹才能回答
 * 「这个文件为什么没上传成功」。`complete` 对 `aborted` 会话回 410。
 */
export async function abortMultipartUpload(input: { userId: string; uploadId: string }): Promise<{ aborted: true }> {
  const session = await ownedSession(input.userId, input.uploadId);
  if (session.status === "completed") throw new UploadError("upload_already_completed", 409);
  await prisma.uploadSession.update({ where: { id: session.id }, data: { status: "aborted", receivedJson: "[]" } });
  // 清理失败不算失败：staging 是纯垃圾，删不掉最多占盘，不能因此告诉调用方
  // 「abort 失败」而让它以为分片还在。
  await rm(blobPath([session.userId, session.projectId, "staging", session.id]), { recursive: true, force: true }).catch(
    () => undefined,
  );
  return { aborted: true };
}

export type CompleteUploadResult = {
  file_id: string;
  upload_id: string;
  filename: string;
  s3_path: string;
  size: number;
  mime: string;
  sha256: string;
  duplicate: boolean;
};

/**
 * 完成：复用 `completeUploadSession`（装配 + 哈希 + 内容寻址 + 幂等）。
 *
 * 返回里 `file_id` 是**最终** `ProjectFile.id`，而 `batch` 阶段的
 * `file_id` 是上传会话 id —— 上游也是这个语义（同一个字段名，两个阶段
 * 指向不同实体：一个是 S3 里的临时对象，一个是文件表里的行）。客户端
 * 只在 complete 之后才拿 `file_id` 去引用文件。
 */
export async function completeMultipartUpload(input: { userId: string; uploadId: string }): Promise<CompleteUploadResult> {
  const session = await ownedSession(input.userId, input.uploadId);
  if (session.method === "direct") throw new UploadError("upload_is_simple", 400);
  if (session.status === "aborted") throw new UploadError("upload_aborted", 410);
  const { file, duplicate } = await completeUploadSession({ userId: input.userId, uploadId: session.id });
  return {
    file_id: file.id,
    upload_id: session.id,
    filename: file.name,
    s3_path: file.relPath,
    size: Number(file.size),
    mime: file.mime,
    sha256: file.sha256,
    duplicate,
  };
}
