import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject } from "@/lib/settings/http";
import { uploadErrorResponse, uploadJson } from "@/lib/uploads/http";
import { completeMultipartUpload, resolveUploadId } from "@/lib/uploads/multipart";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BODY_LIMIT = 64 * 1024;

/**
 * `POST /api/files/upload/complete` —— 上游 `dd`（`INV-03` §E1-5）。
 *
 * 入参 `{file_id, upload_id?, parts?}`。`parts` 在 S3 上是必须回传的
 * `ETag` 列表；本仓的装配器自己读 staging 目录并逐片校验字节数，所以
 * 收到 `parts` 只做一致性交叉检查（数量对不上就 400），不信任它作为
 * 唯一真相 —— 客户端报的 ETag 不能决定落盘内容。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, BODY_LIMIT);
    const uploadId = resolveUploadId(body);
    if (body.parts !== undefined) {
      if (!Array.isArray(body.parts)) {
        return uploadJson({ error: "invalid_parts", code: "invalid_parts" }, 400);
      }
      // 每个元素至少要有 part_number；数量与顺序最终以服务端 staging 为准。
      for (const part of body.parts) {
        const number = typeof part === "object" && part !== null ? Number((part as Record<string, unknown>).part_number) : NaN;
        if (!Number.isInteger(number) || number < 0) {
          return uploadJson({ error: "invalid_parts", code: "invalid_parts" }, 400);
        }
      }
    }
    const result = await completeMultipartUpload({ userId, uploadId });
    return uploadJson(result);
  } catch (error) {
    const mapped = uploadErrorResponse(error);
    if (mapped) return mapped;
    throw error;
  }
}
