import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject } from "@/lib/settings/http";
import { uploadErrorResponse, uploadJson } from "@/lib/uploads/http";
import { abortMultipartUpload, resolveUploadId } from "@/lib/uploads/multipart";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BODY_LIMIT = 16 * 1024;

/**
 * `POST /api/files/multipart/abort` —— 上游 `Wf`（`INV-03` §E1-5）。
 *
 * 入参 `{file_id, upload_id}`。清 staging + 会话标记 `aborted`；之后
 * `complete` 回 410、`part-urls` 回 410，客户端不会拿到半成品。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, BODY_LIMIT);
    const uploadId = resolveUploadId(body);
    const result = await abortMultipartUpload({ userId, uploadId });
    return uploadJson(result);
  } catch (error) {
    const mapped = uploadErrorResponse(error);
    if (mapped) return mapped;
    throw error;
  }
}
