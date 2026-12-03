import { NextResponse } from "next/server";

import { requireLinkedUser } from "@/lib/control/session-user";
import { assertSameOrigin, readJsonObject } from "@/lib/settings/http";
import { uploadErrorResponse, uploadJson } from "@/lib/uploads/http";
import { issuePartUrls, resolveUploadId } from "@/lib/uploads/multipart";
import { UploadError } from "@/lib/uploads/session";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const BODY_LIMIT = 64 * 1024;

/**
 * `POST /api/files/multipart/part-urls` —— 上游 `EW`（`INV-03` §E1-5）。
 *
 * 入参 `{upload_id | file_id, part_numbers:[…]}`，出参
 * `{upload_id, part_size, expires_at, parts:[{part_number, url, expires_at}]}`。
 *
 * 客户端按 5 片一个窗口调用（`uploads/transfer.ts`），过期后重取同一批
 * 分片号即可 —— 令牌自带过期，服务端返回 410 时重签是唯一正确的反应。
 */
export async function POST(req: Request) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    assertSameOrigin(req);
    const body = await readJsonObject(req, BODY_LIMIT);
    const uploadId = resolveUploadId(body);
    const raw = body.part_numbers ?? body.partNumbers ?? (body.part_number !== undefined ? [body.part_number] : undefined);
    if (raw === undefined) throw new UploadError("part_numbers_required", 400);
    const result = await issuePartUrls({ userId, uploadId, partNumbers: raw as number[] });
    return uploadJson(result);
  } catch (error) {
    const mapped = uploadErrorResponse(error);
    if (mapped) return mapped;
    throw error;
  }
}
