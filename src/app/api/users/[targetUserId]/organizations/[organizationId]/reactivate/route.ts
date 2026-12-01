import type { NextResponse } from "next/server";
import { runMemberVerb } from "@/app/api/organizations/_lib/member-route";

export const dynamic = "force-dynamic";

/** POST /api/users/{targetUserId}/organizations/{organizationId}/reactivate — 上游同形端点。 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ targetUserId: string; organizationId: string }> },
): Promise<NextResponse> {
  return runMemberVerb(req, ctx, "reactivate");
}
