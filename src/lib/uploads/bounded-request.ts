import type { UploadSession } from "@prisma/client";
import { UploadError, validateUploadPartSession } from "./session";

export function uploadReadTimeoutMs(): number {
  const raw = process.env.BIOMNI_UPLOAD_READ_TIMEOUT_MS;
  if (raw === undefined) return 120_000;
  if (!/^[1-9]\d*$/.test(raw)) throw new UploadError("上传超时配置无效", 500);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1_000 || value > 300_000) {
    throw new UploadError("上传超时配置无效", 500);
  }
  return value;
}

/** Bound actual stream bytes regardless of Content-Length. */
export async function readBoundedRequest(req: Request, maxBytes: number, deadlineMs = uploadReadTimeoutMs()): Promise<Buffer> {
  if (!req.body) return Buffer.alloc(0);
  const reader = req.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new UploadError("上传读取超时", 408)), deadlineMs);
  });
  try {
    for (;;) {
      const { done, value } = await Promise.race([reader.read(), timeout]);
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > maxBytes) throw new UploadError("请求体超过上传限额", 413);
      chunks.push(Buffer.from(value));
    }
  } catch (error) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    try { reader.releaseLock(); } catch { /* pending read is being cancelled */ }
  }
}

let activeUploads = 0;
export function acquireUploadBody(): () => void {
  if (activeUploads >= 2) throw new UploadError("上传繁忙，请稍后重试", 503);
  activeUploads++;
  let released = false;
  return () => { if (!released) { released = true; activeUploads--; } };
}

/** Validate before acquiring a slot or touching the request body. */
export async function withUploadPartBody<T>(
  req: Request, session: UploadSession | null, userId: string, partNumber: number,
  consume: (body: Buffer, session: UploadSession) => Promise<T>,
): Promise<T> {
  validateUploadPartSession(session, userId, partNumber);
  const release = acquireUploadBody();
  try {
    return await consume(await readBoundedRequest(req, session.partSize), session);
  } finally {
    release();
  }
}

/**
 * 分片通道的并发槽位。
 *
 * `acquireUploadBody()` 的两个槽位是给**直传**留的：一个请求就要吃下整个
 * 50MB 文件。分片的每片只有 `partSize`（服务端下发，≥8MB），5 路并发最多
 * 也就 5×partSize 的驻留内存，因此单独给一组槽位 —— 否则客户端按契约开
 * 5 路并发时会有 3 路立刻拿到 503，只能靠退避重试，白白把并发写成摆设。
 */
export const PART_UPLOAD_SLOTS = 5;
let activeParts = 0;
export function acquirePartSlot(): () => void {
  if (activeParts >= PART_UPLOAD_SLOTS) throw new UploadError("分片上传繁忙，请稍后重试", 503);
  activeParts++;
  let released = false;
  return () => { if (!released) { released = true; activeParts--; } };
}

/** 与 `withUploadPartBody` 同序（先验证元数据、再占用槽位、最后读体）。 */
export async function withSignedPartBody<T>(
  req: Request, session: UploadSession | null, userId: string, partNumber: number,
  consume: (body: Buffer, session: UploadSession) => Promise<T>,
): Promise<T> {
  validateUploadPartSession(session, userId, partNumber);
  const release = acquirePartSlot();
  try {
    return await consume(await readBoundedRequest(req, session.partSize), session);
  } finally {
    release();
  }
}

