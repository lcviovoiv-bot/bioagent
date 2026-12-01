import { NextResponse } from "next/server";
import { hashedKey, readStateBytes, readStateJson } from "@/app/api/account/_lib/server-store";
import type { AvatarFormat } from "../../_lib/avatar";

export const dynamic = "force-dynamic";

type AvatarMeta = { format: AvatarFormat; size: number; updated_at: string };

/**
 * GET /api/users/avatar/{userId}
 *
 * 头像字节由本服务托管（不依赖对象存储）。刻意**不要求登录**：组织成员列表、
 * 邀请页都要显示头像，而头像本身已在用户资料里公开。响应只按 userId 取，
 * 不含任何其他个人信息；不存在时 404（不区分"用户不存在"与"未设置头像"）。
 */
export async function GET(_req: Request, ctx: { params: Promise<{ userId: string }> }) {
  const { userId } = await ctx.params;
  if (!userId || userId.length > 256) return new NextResponse(null, { status: 404 });
  try {
    const meta = await readStateJson<AvatarMeta>(["avatars", `${hashedKey(userId)}.json`]);
    if (!meta) return new NextResponse(null, { status: 404 });
    const bytes = await readStateBytes(["avatars", `${hashedKey(userId)}.${meta.format === "png" ? "png" : "jpg"}`]);
    if (!bytes) return new NextResponse(null, { status: 404 });
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": meta.format === "png" ? "image/png" : "image/jpeg",
        "Content-Length": String(bytes.byteLength),
        // 版本号在 URL query 上，内容不可变，可长缓存。
        "Cache-Control": "public, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
