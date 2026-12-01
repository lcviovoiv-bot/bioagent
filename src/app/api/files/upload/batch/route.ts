import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject } from "@/lib/settings/http";
import { createUploadBatch, parseBatchFiles } from "@/lib/uploads/batch";
import { uploadErrorResponse, uploadJson } from "@/lib/uploads/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** 请求体上限：100 个文件的元数据（名字 + 大小）远小于 256KB。 */
const BODY_LIMIT = 256 * 1024;

/**
 * `POST /api/files/upload/batch` —— 上游 `dk`（`INV-03` §E1-5）。
 *
 * 入参 `{files:[{filename,size,mime_type}], project_id, base_path, idempotency_key}`，
 * 出参 `{files:[…, part_size], expires_at}`。
 *
 * 与上游的唯一差异是不存在 S3 预签名：`simple` 的 `upload_url` 指向本站
 * 的直传表单接口，`multipart` 的 URL 由 `multipart/part-urls` 逐窗口下发。
 * 字段名与形状保持一致，客户端不需要知道后端是不是 S3。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, BODY_LIMIT);
    const files = parseBatchFiles(body.files);
    const projectId = typeof body.project_id === "string" ? body.project_id : typeof body.projectId === "string" ? body.projectId : undefined;
    const basePath = typeof body.base_path === "string" ? body.base_path : undefined;
    const idempotencyKey =
      typeof body.idempotency_key === "string" && body.idempotency_key.trim()
        ? body.idempotency_key.trim().slice(0, 128)
        : undefined;

    const batch = await createUploadBatch({ userId, files, projectId, basePath, idempotencyKey });
    // 契约只允许 `{files, expires_at}`：多带 `project_id` 会让按 zod
    // `.strict()` 校验的客户端整包失败，所以这里显式只取两个字段。
    return uploadJson({ files: batch.files, expires_at: batch.expires_at });
  } catch (error) {
    const mapped = uploadErrorResponse(error);
    if (mapped) return mapped;
    throw error;
  }
}
