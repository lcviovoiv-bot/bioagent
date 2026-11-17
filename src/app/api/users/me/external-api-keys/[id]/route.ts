import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail } from "@/lib/admin/surface/http";
import { ApiKeyInvalid, revokeApiKey } from "@/lib/user/self-service/api-keys";

export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

/**
 * `DELETE /api/users/me/external-api-keys/{id}` —— 吊销单个 key。
 *
 * 幂等：已吊销的再删一次返回 `replayed: true` 与原吊销时刻，不刷新时间戳。
 * 只能吊销自己的 key（id 命中但 userId 不匹配一律 404，不暴露他人的 id 是否存在）。
 */
export async function DELETE(req: Request, { params }: Params) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const { id } = await params;
  try {
    const result = await prisma.$transaction((tx) => revokeApiKey(tx, userId, id));
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof ApiKeyInvalid) return fail(error.reason, error.status);
    return fail("api_key_revoke_failed", 503);
  }
}
