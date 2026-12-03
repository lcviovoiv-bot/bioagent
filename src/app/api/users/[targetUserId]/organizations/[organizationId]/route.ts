import type { NextResponse } from "next/server";
import { runMemberVerb } from "@/app/api/organizations/_lib/member-route";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/users/{targetUserId}/organizations/{organizationId}
 *
 * 上游 `DELETE /v2/users/{p}/organizations/{p}` 的 1:1 对应：把成员置为 `revoked`
 * （软删，保留成员行与审计链；真正的账号级删除走 `/api/account/deletion-request`）。
 */
export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ targetUserId: string; organizationId: string }> },
): Promise<NextResponse> {
  return runMemberVerb(req, ctx, "remove");
}
