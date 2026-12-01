import { NextResponse } from "next/server";

import { prisma } from "@/lib/db";
import { withSignedPartBody } from "@/lib/uploads/bounded-request";
import { uploadErrorResponse, uploadJson } from "@/lib/uploads/http";
import { putUploadPart, UploadError } from "@/lib/uploads/session";
import { verifyPartToken } from "@/lib/uploads/tokens";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * `PUT /api/files/multipart/part?token=…`
 *
 * 分片字节的唯一入口（批量上传通道）。上游这里是 S3 预签名 URL 直传，
 * 本仓没有 S3 也必须保持同一条语义：**URL 自己携带授权**，不依赖 Cookie，
 * 这样 XHR/fetch 在 5 路并发下不必处理同源与 Cookie 竞态。
 *
 * 三种失败必须分开：
 *  - 令牌无效 → 403（不可重试，客户端应重新 `part-urls`）
 *  - 令牌过期 → **410**（可重试：客户端重新签一次即可，见 `transfer.ts`）
 *  - 会话/分片号不符 → 404/400（确定性失败）
 *
 * 把过期做成 410 而不是 403 是这套实现的关键：403 会被客户端当成永久
 * 失败，1 小时以上的大文件上传就永远传不完。
 */
export async function PUT(req: Request) {
  const token = new URL(req.url).searchParams.get("token") || "";
  if (!token) return uploadJson({ error: "token_required", code: "token_required" }, 401);

  const payload = verifyPartToken(token);
  if (payload === "expired") {
    return uploadJson({ error: "presigned_url_expired", code: "RequestExpired" }, 410);
  }
  if (!payload) return uploadJson({ error: "invalid_token", code: "invalid_token" }, 403);

  try {
    const session = await prisma.uploadSession.findUnique({ where: { id: payload.uploadId } });
    // 令牌里的 userId 是权威：即使请求带了别人的 Cookie 也只能写自己的会话。
    const result = await withSignedPartBody(req, session, payload.userId, payload.partNumber, async (body, valid) => {
      const written = await putUploadPart({
        userId: payload.userId,
        uploadId: payload.uploadId,
        partNumber: payload.partNumber,
        body,
      });
      return { written, partCount: valid.partCount };
    });
    return uploadJson({
      upload_id: payload.uploadId,
      part_number: payload.partNumber,
      received: result.written.received,
      part_count: result.partCount,
      progress: result.written.received.length / result.partCount,
    });
  } catch (error) {
    const mapped = uploadErrorResponse(error);
    if (mapped) return mapped;
    if (error instanceof UploadError) return uploadJson({ error: error.message }, error.status);
    throw error;
  }
}
