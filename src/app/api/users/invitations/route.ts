import { NextResponse } from "next/server";
import { GET as listMyInvitations } from "@/app/api/organizations/invitations/route";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, readJsonObject } from "@/lib/admin/surface/http";
import {
  InvitationConflict,
  InvitationInvalid,
  acceptInvitation,
  createInvitation,
} from "@/lib/user/self-service/invitations";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/users/invitations` —— 对应上游同名端点。
 *
 * GET 保持既有行为：直接委托 `GET /api/organizations/invitations`（只按会话
 * 手机号查，不接受任意 phone 参数），响应形状与
 * `tests/wave3e/remaining-core-routes` 的断言一致。
 *
 * POST 是上游有、本仓此前没有的两条写路径：
 *   - `{organizationId, email, role}`：发**邮箱**邀请（需在该组织是 owner/admin）；
 *     与手机号邀请并存，落 `OrganizationInvitation.email`，phone 通道那列留空。
 *   - `{token}`：接受邀请（账号邮箱必须与受邀邮箱一致）。
 */
export async function GET(req: Request) {
  return listMyInvitations(req);
}

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");

  try {
    if (typeof body.token === "string" && body.token) {
      const result = await prisma.$transaction((tx) => acceptInvitation(tx, userId, body.token as string));
      return NextResponse.json(result);
    }
    if (typeof body.organizationId === "string" && typeof body.email === "string") {
      const result = await prisma.$transaction((tx) => createInvitation(tx, userId, {
        organizationId: body.organizationId as string,
        email: body.email as string,
        role: typeof body.role === "string" ? body.role : undefined,
      }));
      return NextResponse.json(result, { status: 201 });
    }
    return fail("organization_id_and_email_or_token_required");
  } catch (error) {
    if (error instanceof InvitationInvalid) return fail(error.reason, error.status);
    if (error instanceof InvitationConflict) return fail(error.reason, 409);
    return fail("invitation_failed", 503);
  }
}
