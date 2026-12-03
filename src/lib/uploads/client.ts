"use client";

/** 浏览器端文件上传，负责分片、重试和断点续传。 */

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

export type ListedFile = {
  id: string;
  name: string;
  kind: string;
  relPath?: string;
  size?: number;
  uploadMethod?: string;
  createdAt?: string;
};

export type UploadProgress = (done: number, total: number) => void;

export type UploadedFile = {
  id?: string;
  name: string;
  method: UploadMethod;
  /** 直传返回的服务端体检摘要（表格类文件才有）。 */
  profileSummary?: string;
  /**
   * 服务端判定云盘里已有同样内容的文件：没有新建记录，只把原记录顶到列表最前。
   * 为 true 时调用方必须给用户一句解释，否则「传完列表没变」看起来像没上传。
   */
  duplicate?: boolean;
  /** 服务端记录里的文件名；与本次上传的文件名不同时，说明同一份内容换了个名字。 */
  storedName?: string;
  /**
   * ProjectFile.relPath from the upload response. Pasted images live under
   * `…/in/…`, which the conversation-scoped results list never returns — so
   * the composer must keep this path to build a preview/download href.
   */
  relPath?: string;
  /** Optional local object URL for an image chip thumbnail before reload. */
  previewUrl?: string;
};

export type UploadFailure = { name: string; error: string };

export type UploadBatchResult = {
  uploaded: UploadedFile[];
  failed: UploadFailure[];
};

/** 服务端响应里的 file.id，用于把新文件回填到列表。 */
type DirectUploadResponse = {
  file?: { id?: string; name?: string; relPath?: string };
  profile?: { summary?: string };
  /** 内容与云盘里已有文件相同：未新建记录，只把原记录顶到最前。 */
  duplicate?: boolean;
};

async function uploadDirectFile(file: File, options: UploadFilesOptions): Promise<UploadedFile> {
  const fd = new FormData();
  fd.append("file", file);
  if (options.projectId) fd.append("projectId", options.projectId);
  if (options.folderId) fd.append("folderId", options.folderId);
  if (file.webkitRelativePath) fd.append("relativePath", file.webkitRelativePath);
  const res = await fetch("/api/files", { method: "POST", headers: authHeaders(), body: fd });
  const data = (await res.json().catch(() => ({}))) as DirectUploadResponse & { error?: string };
  if (!res.ok) throw new Error(data.error || "直传失败");
  return {
    id: data.file?.id,
    name: file.name,
    method: "direct",
    profileSummary: data.profile?.summary,
    duplicate: data.duplicate === true,
    storedName: data.file?.name,
    relPath: typeof data.file?.relPath === "string" ? data.file.relPath : undefined,
  };
}

async function uploadMultipartFile(
  file: File,
  method: UploadMethod,
  onPart: UploadProgress,
  options: UploadFilesOptions,
): Promise<UploadedFile> {
  const initRes = await fetch("/api/uploads/init", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders() },
    body: JSON.stringify({ name: file.webkitRelativePath || file.name, sizeBytes: file.size, mime: file.type, projectId: options.projectId, folderId: options.folderId }),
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

  async function complete(): Promise<{
    ok: boolean;
    error: string;
    id?: string;
    storedName?: string;
    duplicate?: boolean;
    relPath?: string;
  }> {
    const fin = await fetch(`/api/uploads/${uploadId}/complete`, {
      method: "POST",
      headers: authHeaders(),
    });
    const finData = (await fin.json().catch(() => ({}))) as {
      error?: string;
      file?: { id?: string; name?: string; relPath?: string };
      duplicate?: boolean;
    };
    return {
      ok: fin.ok,
      error: finData.error || "合并分片失败",
      id: finData.file?.id,
      storedName: finData.file?.name,
      duplicate: finData.duplicate === true,
      relPath: typeof finData.file?.relPath === "string" ? finData.file.relPath : undefined,
    };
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
  return {
    id: result.id,
    name: file.name,
    method,
    duplicate: result.duplicate === true,
    storedName: result.storedName,
    relPath: result.relPath,
  };
}

export type UploadFilesOptions = {
  /** 上传目标目录（云盘内已有目录的 id）。 */
  folderId?: string;
  /** 每个文件开始上传时回调，用于显示「已判定：…」这类状态。 */
  onFile?: (file: File, method: UploadMethod) => void;
  /** 当前文件的分片进度。 */
  onProgress?: UploadProgress;
  /**
   * 显式写入目标（用户选中的项目）。缺省时服务端沿用旧行为（最早创建的项目），
   * 这正是「在项目 B 里上传却落进 A」的根因，所以知道项目上下文的界面必须传。
   */
  projectId?: string;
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
        // Biomni shows a mid-flight bar for pasted screenshots; emit a short
        // ramp so Notes/Uploading UI is not a 0→100 jump on small PNG/JPEG.
        opts.onProgress?.(0, 1);
        emitUploadProgress({ name: file.name, phase: "progress", percent: 12 });
        const uploaded = await uploadDirectFile(file, opts);
        emitUploadProgress({ name: file.name, phase: "progress", percent: 90 });
        opts.onProgress?.(1, 1);
        result.uploaded.push(uploaded);
      } else {
        const progress = (done: number, total: number) => {
          opts.onProgress?.(done, total);
          emitUploadProgress({ name: file.name, phase: "progress", percent: total > 0 ? (done / total) * 100 : 0 });
        };
        result.uploaded.push(await uploadMultipartFile(file, strategy.method, progress, opts));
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

/**
 * 「这次传的内容云盘里已经有了」的提示文案；没有重复项时返回空串。
 *
 * 服务端按 sha256 去重，命中时不会新增条目，只把原记录顶到最前。没有这句话的话，
 * 用户看到的就是「上传成功但列表没多出东西」，会以为上传坏了。
 */
export function describeDuplicates(files: UploadedFile[]): string {
  const duplicates = files.filter((file) => file.duplicate);
  if (!duplicates.length) return "";
  const names = duplicates.slice(0, 3).map((file) => file.storedName || file.name);
  const rest = duplicates.length > 3 ? ` 等 ${duplicates.length} 个文件` : "";
  return `云盘里已有相同内容的文件：${names.join("、")}${rest}，已置顶`;
}
