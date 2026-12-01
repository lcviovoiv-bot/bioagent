import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireLinkedUser } from "@/lib/control/session-user";
import { resolveProjectFileAccess } from "@/lib/files/project-file-access";
import { molecularFormatOf } from "@/lib/chem/mol-format";
import { buildPreviewPayload, downloadUrlForSegments, PREVIEW_URL_TTL_MS } from "@/lib/chem/preview-url";

/**
 * GET /api/files/[id]/preview —— 预览句柄换发（对齐上游 `GET /v2/files/{id}/preview`）。
 *
 * 契约（INV-01 D-6/D-7）：
 *   请求：带会话（cookie / `x-auth-token`），**必须**是对该文件可见的用户；
 *   响应：`{ download_url, expiresAt }`，其中 `expiresAt = now + 780_000`（13 分钟，
 *         上游 `78e4`）。分子文件额外附 `format`，其余为 `null`。
 *
 * 为什么不是 S3 预签名：我方字节在本地 blob（`blobPath`），前端拿到的
 * `download_url` 走同源 `/api/files/<relPath>`，每次读取都重新鉴权。语义等价：
 * URL 短命、可重新换发、不向前端下发长期凭据。
 *
 * 归属校验：先按 id 取行，再走 `resolveProjectFileAccess`（owner / 项目成员 /
 * 同组织可见三档）；查不到与无权都返回 404，不泄露「这个文件登记在哪个项目」。
 * 路径第一段必须是**归属人**的 user id（与 `[...path]` 读取面的边界一致）。
 */
export const dynamic = "force-dynamic";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const { id } = await ctx.params;
  if (!id || typeof id !== "string") {
    return NextResponse.json({ error: "file_not_found" }, { status: 404 });
  }

  const file = await prisma.projectFile.findUnique({ where: { id } });
  if (!file) return NextResponse.json({ error: "file_not_found" }, { status: 404 });

  const access = await resolveProjectFileAccess(userId, file);
  if (!access) return NextResponse.json({ error: "file_not_found" }, { status: 404 });

  // 文件夹没有「可预览的字节」，上游这类请求也拿不到 download_url。
  if (file.kind === "folder") {
    return NextResponse.json({ error: "preview_not_supported" }, { status: 415 });
  }

  const segments = file.relPath.replace(/\\/g, "/").split("/").filter(Boolean);
  if (segments.length === 0 || segments[0] !== access.project.userId) {
    return NextResponse.json({ error: "file_not_found" }, { status: 404 });
  }

  return NextResponse.json(
    buildPreviewPayload(downloadUrlForSegments(segments), {
      format: molecularFormatOf(file.name),
    }),
    {
      headers: {
        // 换发结果本身不缓存；缓存策略在前端（`PreviewUrlCache`，同样 13 分钟）。
        "cache-control": "no-store",
        "x-preview-ttl-ms": String(PREVIEW_URL_TTL_MS),
      },
    },
  );
}
