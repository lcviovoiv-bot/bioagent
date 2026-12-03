/**
 * 分片上传的客户端引擎 —— 参数逐条对齐 `INV-03` §E1-5 / §4.4。
 *
 * 与 UI 无关：传输层由调用方注入（`fetch`、XHR、测试里的假实现都可以），
 * 因此这套「5 路并发 → 批量取预签名 → 4 次退避 → 过期重签 → 断点续传」
 * 的时序可以在 `node:test` 里被精确断言，不需要真的传几十 GB。
 *
 * 三条从上游抄来的时序：
 *  1. **窗口 5 片**：一次 `part-urls` 请求覆盖当前窗口，然后 5 个 PUT 并行。
 *     逐片取 URL 会把往返次数放大 5 倍（1GB 文件 = 128 次签权请求）。
 *  2. **重试 4 次、1s/2s/4s**：退避只在「可重试」失败上发生（见 `retry.ts`）。
 *  3. **重试前重签**：第 2 次尝试起不再用首次的 URL —— 预签名大概率已经
 *     过期，拿旧 URL 重试只会再失败一次。这条让「过期」和「限流」共用同一
 *     条重试路径，也是上游 `if(e>1){h="part_url"}` 的原意。
 *
 * 比上游多的一条：**先查已收分片再开工**（`receivedParts`）。上游的
 * `upload_id` 只活在内存 zustand store 里，刷新即丢；本仓的
 * `UploadSession.receivedJson` 是持久的，所以刷新后能接着传（§4.5）。
 */
import { isExpiredSignature, isRetryableUploadFailure, MAX_UPLOAD_ATTEMPTS, PART_CONCURRENCY, retryDelayMs } from "./retry";

export type PartSlice = { partNumber: number; start: number; end: number };

/** 与 S3 multipart 的硬上限一致；超过说明 `partSize` 下发错了。 */
export const MAX_PART_COUNT = 10_000;

/**
 * 切片。`end` 是开区间，末片取余数 —— 与服务端 `putUploadPart` 的校验
 * （非末片必须恰好 `partSize`、末片必须等于剩余字节）完全一致。
 */
export function planParts(sizeBytes: number, partSize: number): PartSlice[] {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) throw new Error("invalid_size");
  if (!Number.isSafeInteger(partSize) || partSize <= 0) throw new Error("invalid_part_size");
  const count = Math.ceil(sizeBytes / partSize);
  if (count > MAX_PART_COUNT) throw new Error("too_many_parts");
  const parts: PartSlice[] = [];
  for (let i = 0; i < count; i += 1) {
    parts.push({ partNumber: i, start: i * partSize, end: Math.min(sizeBytes, (i + 1) * partSize) });
  }
  return parts;
}

export type UploadTransport = {
  /** 批量取当前窗口的预签名 URL。 */
  requestPartUrls: (input: { fileId: string; uploadId: string; partNumbers: number[] }) => Promise<Map<number, string>>;
  /** 单片的 PUT。失败时必须抛出带 `status` / `code` 的对象（见 `retry.ts`）。 */
  putPart: (input: { url: string; partNumber: number; start: number; end: number }) => Promise<void>;
  /** 服务端已收下的分片号（断点续传的唯一依据）。 */
  receivedParts: (input: { uploadId: string }) => Promise<number[]>;
  complete: (input: { fileId: string; uploadId: string }) => Promise<void>;
  abort: (input: { fileId: string; uploadId: string }) => Promise<void>;
  /** 注入时钟，测试里可以立刻返回。 */
  sleep?: (ms: number) => Promise<void>;
};

export type UploadRunInput = {
  fileId: string;
  uploadId: string;
  sizeBytes: number;
  partSize: number;
  transport: UploadTransport;
  signal?: AbortSignal;
  onProgress?: (input: { uploadedParts: number; totalParts: number; bytesUploaded: number }) => void;
};

export type UploadRunResult = {
  /** 本次真正 PUT 的分片数。 */
  uploadedParts: number;
  /** 从服务端状态里直接认下的分片数（>0 表示这是一次续传）。 */
  resumedParts: number;
  bytesUploaded: number;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * 跑完一个文件的全部分片。
 *
 * 失败语义：单片用尽 4 次仍失败就抛给调用方，**不自动 abort** —— 会话和已
 * 传分片保留在服务端，用户点「重试」就是一次续传，而不是从 0 开始。
 * 只有收到 `signal.abort()`（用户主动取消）才真正 abort。
 */
export async function runMultipartUpload(input: UploadRunInput): Promise<UploadRunResult> {
  const parts = planParts(input.sizeBytes, input.partSize);
  const sleep = input.transport.sleep ?? defaultSleep;
  const received = new Set(await input.transport.receivedParts({ uploadId: input.uploadId }));
  const done = new Set<number>();
  for (const part of parts) {
    if (received.has(part.partNumber)) done.add(part.partNumber);
  }
  const resumedParts = done.size;

  let uploadedParts = 0;
  let bytesUploaded = 0;
  const report = () => input.onProgress?.({ uploadedParts: done.size, totalParts: parts.length, bytesUploaded });

  const abortNow = async () => {
    await input.transport.abort({ fileId: input.fileId, uploadId: input.uploadId });
    throw new DOMException("upload_aborted", "AbortError");
  };

  if (input.signal?.aborted) await abortNow();
  report();
  if (resumedParts) {
    // 续传时进度条必须从「已收分片」起跳，否则用户会看到 0% 停住。
    bytesUploaded = parts.filter((part) => done.has(part.partNumber)).reduce((sum, part) => sum + (part.end - part.start), 0);
    report();
  }

  const pending = parts.filter((part) => !done.has(part.partNumber));

  for (let windowStart = 0; windowStart < pending.length; windowStart += PART_CONCURRENCY) {
    if (input.signal?.aborted) await abortNow();
    const window = pending.slice(windowStart, windowStart + PART_CONCURRENCY);
    const urls = await input.transport.requestPartUrls({
      fileId: input.fileId,
      uploadId: input.uploadId,
      partNumbers: window.map((part) => part.partNumber),
    });

    await Promise.all(
      window.map(async (part) => {
        let url = urls.get(part.partNumber) ?? "";
        for (let attempt = 1; attempt <= MAX_UPLOAD_ATTEMPTS; attempt += 1) {
          if (input.signal?.aborted) await abortNow();
          try {
            // 第 2 次尝试起重签：首发的 URL 大概率已经过期。
            if (!url || attempt > 1) {
              const refreshed = await input.transport.requestPartUrls({
                fileId: input.fileId,
                uploadId: input.uploadId,
                partNumbers: [part.partNumber],
              });
              url = refreshed.get(part.partNumber) ?? "";
              if (!url) throw new Error("part_url_missing");
            }
            await input.transport.putPart({ url, partNumber: part.partNumber, start: part.start, end: part.end });
            done.add(part.partNumber);
            uploadedParts += 1;
            bytesUploaded += part.end - part.start;
            report();
            return;
          } catch (error) {
            if (input.signal?.aborted) await abortNow();
            // 签名过期：立即重签再试，不烧退避时间（第 2 次尝试会重签）。
            if (isExpiredSignature(error)) {
              url = "";
              if (attempt === MAX_UPLOAD_ATTEMPTS) throw error;
              continue;
            }
            if (!isRetryableUploadFailure(error) || attempt === MAX_UPLOAD_ATTEMPTS) throw error;
            await sleep(retryDelayMs(attempt));
            // 重试前丢弃旧 URL，让下一轮走重签分支。
            url = "";
          }
        }
      }),
    );
  }

  if (done.size !== parts.length) throw new Error("parts_incomplete");
  await input.transport.complete({ fileId: input.fileId, uploadId: input.uploadId });
  return { uploadedParts, resumedParts, bytesUploaded };
}
