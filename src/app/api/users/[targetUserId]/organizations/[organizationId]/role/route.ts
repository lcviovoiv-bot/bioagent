import type { NextResponse } from "next/server";
import { runMemberVerb } from "@/app/api/organizations/_lib/member-route";

export const dynamic = "force-dynamic";

/** PATCH /api/users/{targetUserId}/organizations/{organizationId}/role — body 严格 `{role}`。 */
export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ targetUserId: string; organizationId: string }> },
): Promise<NextResponse> {
  return runMemberVerb(req, ctx, "role");
}
