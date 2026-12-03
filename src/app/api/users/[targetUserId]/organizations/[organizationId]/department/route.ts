import type { NextResponse } from "next/server";
import { runMemberVerb } from "@/app/api/organizations/_lib/member-route";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/users/{targetUserId}/organizations/{organizationId}/department
 * body 严格 `{department}`（空串表示清空）。
 */
export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ targetUserId: string; organizationId: string }> },
): Promise<NextResponse> {
  return runMemberVerb(req, ctx, "department");
}
