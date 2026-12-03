"use client";

/**
 * 浏览器侧的批量上传适配器：`/api/files/upload/batch` 拿计划 → 按
 * `upload_type` 分流（simple 直接 POST 预签名表单 / multipart 走
 * `transfer.ts` 的引擎）→ `/api/files/upload/complete` 收口。
 *
 * 为什么单独一层：`transfer.ts` 刻意不认识 HTTP（传输由调用方注入），
 * 这样才能在 `node:test` 里精确断言时序；真正把 `fetch` 接进去、把
 * 服务端错误映射成 `{status, code}` 的活儿留在这里。
 *
 * `part_size` 用服务端下发的那份（`INV-03` §4.4）。`strategy.ts` 的
 * 客户端分档只作为「计划里没带 part_size」时的兜底 —— 两边算出来的
 * 片数不一致会让 `complete` 直接判字节数不符。
 */
import { chooseUploadStrategy } from "./strategy";
import { runMultipartUpload, type UploadTransport } from "./transfer";

export type BatchFileSpec = { filename: string; size: number; mime_type?: string };

export type BatchSlot = {
  file_id: string;
  filename: string;
  s3_path: string;
  upload_type: "simple" | "multipart";
  upload_url: string;
  upload_fields?: Record<string, string>;
  upload_id?: string;
  part_size?: number;
};

export type BatchPlan = { files: BatchSlot[]; expires_at: string };

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** 读出 `[start, end)` 这一段字节。浏览器里就是 `file.slice(start, end)`。 */
export type ReadChunk = (file: BatchFileSpec, start: number, end: number) => Promise<Blob>;

export type BatchUploadOutcome = {
  file_id: string;
  filename: string;
  s3_path: string;
  bytes: number;
  resumed: boolean;
};

/** 服务端 JSON 错误 → 带 `status`/`code` 的异常，`retry.ts` 靠这两个字段判定。 */
export async function toTransferError(res: Response): Promise<Error & { status: number; code?: string }> {
  let code: string | undefined;
  try {
    const body = (await res.json()) as { error?: unknown; code?: unknown };
    code = typeof body.code === "string" ? body.code : typeof body.error === "string" ? body.error : undefined;
  } catch {
    code = undefined;
  }
  const error = new Error(code || `http_${res.status}`) as Error & { status: number; code?: string };
  error.status = res.status;
  if (code) error.code = code;
  return error;
}

async function readJson<T>(res: Response): Promise<T> {
  if (!res.ok) throw await toTransferError(res);
  return (await res.json()) as T;
}

/** `POST /api/files/upload/batch`。响应就是上游那五个字段，不做二次包装。 */
export async function requestBatchPlan(input: {
  files: BatchFileSpec[];
  projectId?: string;
  idempotencyKey?: string;
  fetchImpl?: FetchLike;
}): Promise<BatchPlan> {
  const fetchImpl: FetchLike = input.fetchImpl ?? ((url, init) => fetch(url, init));
  const res = await fetchImpl("/api/files/upload/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      project_id: input.projectId,
      files: input.files.map((file) => ({
        filename: file.filename,
        size: file.size,
        mime_type: file.mime_type,
      })),
      idempotency_key: input.idempotencyKey,
    }),
  });
  const plan = await readJson<BatchPlan>(res);
  for (const slot of plan.files) {
    if (slot.upload_type === "multipart" && !slot.upload_id) {
      throw new Error("batch_plan_missing_upload_id");
    }
  }
  return plan;
}

/**
 * `simple` 档：S3 POST policy。字段必须**全部**先于 `file` 追加 —— 顺序错了
 * S3 会以 `InvalidArgument` 拒签，而错误信息完全指不到「顺序」这件事。
 */
export async function postSimpleUpload(input: {
  slot: BatchSlot;
  file: BatchFileSpec;
  readChunk: ReadChunk;
  fetchImpl?: FetchLike;
}): Promise<void> {
  const fetchImpl: FetchLike = input.fetchImpl ?? ((url, init) => fetch(url, init));
  const form = new FormData();
  for (const [key, value] of Object.entries(input.slot.upload_fields ?? {})) form.append(key, value);
  form.append("file", await input.readChunk(input.file, 0, input.file.size));
  const res = await fetchImpl(input.slot.upload_url, { method: "POST", body: form });
  // S3 的成功码是 204（或 200 + 空体），两者都算过。
  if (!res.ok) throw await toTransferError(res);
}

/** 分片档的传输实现：三条 URL 都指回本仓的路由。 */
export function createBatchTransport(input: {
  slot: BatchSlot;
  file: BatchFileSpec;
  readChunk: ReadChunk;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
}): UploadTransport {
  const fetchImpl: FetchLike = input.fetchImpl ?? ((url, init) => fetch(url, init));
  const uploadId = input.slot.upload_id ?? "";
  const authJson = (body: unknown): RequestInit => ({
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  return {
    async requestPartUrls({ partNumbers }) {
      const res = await fetchImpl(
        "/api/files/multipart/part-urls",
        authJson({ upload_id: uploadId, file_id: input.slot.file_id, part_numbers: partNumbers }),
      );
      const body = await readJson<{ parts?: Array<{ part_number: number; url: string }> }>(res);
      const map = new Map<number, string>();
      for (const part of body.parts ?? []) map.set(Number(part.part_number), part.url);
      return map;
    },
    async putPart({ url, partNumber, start, end }) {
      const res = await fetchImpl(url, {
        method: "PUT",
        body: await input.readChunk(input.file, start, end),
        // S3 的预签名 URL 不接受 `Content-Type`，加了会签不过。
        headers: {},
      });
      if (!res.ok) throw await toTransferError(res);
      void partNumber;
    },
    async receivedParts() {
      const res = await fetchImpl(`/api/uploads/${encodeURIComponent(uploadId)}`, { method: "GET" });
      const body = await readJson<{ received?: number[] }>(res);
      return (body.received ?? []).map(Number);
    },
    async complete() {
      const res = await fetchImpl(
        "/api/files/upload/complete",
        authJson({ file_id: input.slot.file_id, upload_id: uploadId }),
      );
      await readJson<unknown>(res);
    },
    async abort() {
      const res = await fetchImpl(
        "/api/files/multipart/abort",
        authJson({ file_id: input.slot.file_id, upload_id: uploadId }),
      );
      // abort 幂等：404 说明会话已经不在了，目的达到。
      if (!res.ok && res.status !== 404) throw await toTransferError(res);
    },
    sleep: input.sleep,
  };
}

/**
 * 跑完一个 batch 计划里的所有文件。
 *
 * 一个文件失败不打断其余文件（批量导入里「3 个成功 1 个失败」比「0 个成功」
 * 有用得多），失败项逐条带 `error` 回给调用方。
 */
export async function uploadViaBatch(input: {
  files: BatchFileSpec[];
  projectId?: string;
  idempotencyKey?: string;
  readChunk: ReadChunk;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  signal?: AbortSignal;
  onProgress?: (info: { filename: string; uploadedBytes: number; totalBytes: number }) => void;
}): Promise<{ uploaded: BatchUploadOutcome[]; failed: Array<{ filename: string; error: string }> }> {
  const plan = await requestBatchPlan({
    files: input.files,
    projectId: input.projectId,
    idempotencyKey: input.idempotencyKey,
    fetchImpl: input.fetchImpl,
  });
  const byName = new Map(input.files.map((file) => [file.filename, file]));
  const uploaded: BatchUploadOutcome[] = [];
  const failed: Array<{ filename: string; error: string }> = [];

  for (const slot of plan.files) {
    const file = byName.get(slot.filename);
    if (!file) {
      failed.push({ filename: slot.filename, error: "plan_file_unknown" });
      continue;
    }
    try {
      if (slot.upload_type === "multipart") {
        // part_size 以服务端为准；计划里没带才退回客户端分档。
        const partSize = slot.part_size ?? chooseUploadStrategy(file.size).partSize;
        if (!partSize) throw new Error("part_size_missing");
        const result = await runMultipartUpload({
          fileId: slot.file_id,
          uploadId: slot.upload_id ?? "",
          sizeBytes: file.size,
          partSize,
          signal: input.signal,
          transport: createBatchTransport({
            slot: { ...slot, part_size: partSize },
            file,
            readChunk: input.readChunk,
            fetchImpl: input.fetchImpl,
            sleep: input.sleep,
          }),
          onProgress: (info) =>
            input.onProgress?.({
              filename: file.filename,
              uploadedBytes: info.bytesUploaded,
              totalBytes: file.size,
            }),
        });
        uploaded.push({
          file_id: slot.file_id,
          filename: slot.filename,
          s3_path: slot.s3_path,
          bytes: result.bytesUploaded,
          resumed: result.resumedParts > 0,
        });
      } else {
        await postSimpleUpload({ slot, file, readChunk: input.readChunk, fetchImpl: input.fetchImpl });
        const res = await (input.fetchImpl ?? ((url: string, init?: RequestInit) => fetch(url, init)))(
          "/api/files/upload/complete",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ file_id: slot.file_id }),
          },
        );
        await readJson<unknown>(res);
        input.onProgress?.({ filename: file.filename, uploadedBytes: file.size, totalBytes: file.size });
        uploaded.push({
          file_id: slot.file_id,
          filename: slot.filename,
          s3_path: slot.s3_path,
          bytes: file.size,
          resumed: false,
        });
      }
    } catch (error) {
      failed.push({ filename: slot.filename, error: error instanceof Error ? error.message : "upload_failed" });
    }
  }

  return { uploaded, failed };
}
