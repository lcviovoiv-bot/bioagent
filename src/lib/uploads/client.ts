"use client";

/**
 * 浏览器端上传实现（直传 / 分片），供中间对话栏与右侧文件面板共用。
 *
 * 这段逻辑原先只长在 FileUploader 里。中间对话栏要支持「拖进来松手即上传」，
 * 若把同一套分片、重试、断点续传再抄一份，两处就会各自漂移。这里抽成唯一的
 * 客户端上传入口，组件只负责各自的 UI（进度、提示、列表刷新）。
 */

import { authHeaders } from "@/lib/client-auth";
import { chooseUploadStrategy, type UploadMethod } from "@/lib/uploads/strategy";
import { emitUploadProgress } from "@/lib/uploads/progress-events";

/** 并发分片数。串行上传大文件太慢，过高又容易把本机带宽打满。 */
const CONCURRENCY = 3;
/** 单分片重试预算——偶发 RST 不该让用户重传整个文件。 */
const PART_MAX_RETRIES = 4;
const PART_RETRY_BASE_MS = 400;
/** 「查缺失 → 补传 → 再合并」最多尝试几轮。 */
const COMPLETE_MAX_ROUNDS = 3;

export type UploadProgress = (done: number, total: number) => void;

export type UploadedFile = {
  id?: string;
  name: string;
  method: UploadMethod;
  /** 直传返回的服务端体检摘要（表格类文件才有）。 */
  profileSummary?: string;
};

export type UploadFailure = { name: string; error: string };

export type UploadBatchResult = {
  uploaded: UploadedFile[];
  failed: UploadFailure[];
};

/** 服务端响应里的 file.id，用于把新文件回填到列表。 */
type DirectUploadResponse = {
  file?: { id?: string };
  profile?: { summary?: string };
};

async function uploadDirectFile(file: File): Promise<UploadedFile> {
  const fd = new FormData();
  fd.append("file", file);
  const res = await fetch("/api/files", { method: "POST", headers: authHeaders(), body: fd });
  const data = (await res.json().catch(() => ({}))) as DirectUploadResponse & { error?: string };
  if (!res.ok) throw new Error(data.error || "直传失败");
  return { id: data.file?.id, name: file.name, method: "direct", profileSummary: data.profile?.summary };
}

async function uploadMultipartFile(
  file: File,
  method: UploadMethod,
  onPart: UploadProgress,
): Promise<UploadedFile> {
  const initRes = await fetch("/api/uploads/init", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ name: file.name, sizeBytes: file.size, mime: file.type }),
  });
  const init = (await initRes.json().catch(() => ({}))) as {
    uploadId?: string;
    partSize?: number;
    partCount?: number;
    error?: string;
  };
  if (!initRes.ok || !init.uploadId || !init.partSize || !init.partCount) {
    throw new Error(init.error || "初始化上传失败");
  }
  const { uploadId, partSize, partCount } = init;

  let done = 0;
  const queue = Array.from({ length: partCount }, (_, i) => i);

  /**
   * One part, retried with exponential backoff. A momentary RST used to fail
   * the whole upload; network hiccups are normal on a 100 MB transfer and
   * must not cost the user a restart.
   */
  async function putPart(partNumber: number): Promise<void> {
    const start = partNumber * partSize!;
    const end = Math.min(file.size, start + partSize!);
    const blob = file.slice(start, end);
    let lastError = "";
    for (let attempt = 0; attempt <= PART_MAX_RETRIES; attempt++) {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, PART_RETRY_BASE_MS * 2 ** (attempt - 1)));
      }
      try {
        const buf = new Uint8Array(await blob.arrayBuffer());
        const res = await fetch(`/api/uploads/${uploadId}/parts/${partNumber}`, {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream", ...authHeaders() },
          body: buf,
        });
        if (res.ok) return;
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        lastError = data.error || `HTTP ${res.status}`;
      } catch (e) {
        lastError = e instanceof Error ? e.message : "网络中断";
      }
    }
    throw new Error(`分片 ${partNumber} 上传失败（已重试 ${PART_MAX_RETRIES} 次）：${lastError}`);
  }

  async function worker() {
    while (queue.length) {
      const partNumber = queue.shift();
      if (partNumber === undefined) return;
      await putPart(partNumber);
      done += 1;
      onPart(done, partCount!);
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, partCount) }, () => worker()));

  /** Ask the server which parts landed, instead of guessing from one error. */
  async function missingParts(): Promise<number[]> {
    const res = await fetch(`/api/uploads/${uploadId}`, { headers: authHeaders() });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => ({}))) as { missing?: number[] };
    return Array.isArray(data.missing) ? data.missing : [];
  }

  async function complete(): Promise<{ ok: boolean; error: string; id?: string }> {
    const fin = await fetch(`/api/uploads/${uploadId}/complete`, {
      method: "POST",
      headers: authHeaders(),
    });
    const finData = (await fin.json().catch(() => ({}))) as { error?: string; file?: { id?: string } };
    return { ok: fin.ok, error: finData.error || "合并分片失败", id: finData.file?.id };
  }

  let result = await complete();
  // Resume rather than restart: re-send only what the server is missing.
  for (let round = 0; !result.ok && round < COMPLETE_MAX_ROUNDS; round++) {
    const missing = await missingParts();
    if (!missing.length) break;
    done = Math.max(0, done - missing.length);
    for (const partNumber of missing) {
      await putPart(partNumber);
      done += 1;
      onPart(Math.min(done, partCount), partCount);
    }
    result = await complete();
  }
  if (!result.ok) throw new Error(result.error);
  return { id: result.id, name: file.name, method };
}

export type UploadFilesOptions = {
  /** 每个文件开始上传时回调，用于显示「已判定：…」这类状态。 */
  onFile?: (file: File, method: UploadMethod) => void;
  /** 当前文件的分片进度。 */
  onProgress?: UploadProgress;
};

/**
 * 上传一批文件，按体积自动选择通道。逐个上传并隔离失败：一个文件出错不会
 * 影响其余文件，调用方拿到完整的成功/失败清单再决定怎么提示。
 */
export async function uploadFiles(
  list: FileList | File[],
  opts: UploadFilesOptions = {},
): Promise<UploadBatchResult> {
  const filesToUpload = Array.from(list).filter((f) => f.size > 0 && !f.name.startsWith("."));
  const result: UploadBatchResult = { uploaded: [], failed: [] };

  for (const file of filesToUpload) {
    try {
      const strategy = chooseUploadStrategy(file.size);
      opts.onFile?.(file, strategy.method);
      emitUploadProgress({ name: file.name, phase: "start", percent: 0 });
      if (strategy.method === "direct") {
        opts.onProgress?.(1, 1);
        emitUploadProgress({ name: file.name, phase: "progress", percent: 100 });
        result.uploaded.push(await uploadDirectFile(file));
      } else {
        const progress = (done: number, total: number) => {
          opts.onProgress?.(done, total);
          emitUploadProgress({ name: file.name, phase: "progress", percent: total > 0 ? (done / total) * 100 : 0 });
        };
        result.uploaded.push(await uploadMultipartFile(file, strategy.method, progress));
      }
      emitUploadProgress({ name: file.name, phase: "done", percent: 100 });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      emitUploadProgress({ name: file.name, phase: "error", percent: 100, error: message });
      result.failed.push({ name: file.name, error: message });
    }
  }
  return result;
}
