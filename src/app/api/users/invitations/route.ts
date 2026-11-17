import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, readJsonObject } from "@/lib/admin/surface/http";
import {
  InvitationConflict,
  InvitationInvalid,
  acceptInvitation,
  createInvitation,
  listInvitations,
} from "@/lib/user/self-service/invitations";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/users/invitations` —— 对应上游同名端点。
 *
 * GET：我收到的（按账号邮箱匹配）+ 我发出的 + 我创建的邀请码。
 * POST：两种载荷
 *   - `{organizationId, email, role}`：发组织邀请（需在该组织是 owner/admin）
 *   - `{token}`：接受邀请（邮箱必须与受邀邮箱一致）
 *
 * 注意 `received` 依赖账号已绑定邮箱——没绑就是空数组，不是"没人邀请你"。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  return NextResponse.json(await listInvitations(userId));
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
