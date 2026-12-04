import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, readJsonObject } from "@/lib/admin/surface/http";
import { InvitationInvalid, createInvitationCode } from "@/lib/user/self-service/invitations";

export const dynamic = "force-dynamic";

/**
 * `POST /api/users/invitation-codes` —— 签发邀请码。
 *
 * 这是 `/users/invitation-codes/consume` 的发放侧：任何登录用户都能签，
 * 默认 1 次、30 天有效；上限 100 次 / 365 天，避免误传一个"无限码"。
 * 已签的码与用量在 `/api/users/invitations` 的 `codes` 里可见。
 */
export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = (await readJsonObject(req)) ?? {};
  const maxUses = Number(body.maxUses ?? 1);
  const expiresInDays = Number(body.expiresInDays ?? 30);
  try {
    const result = await prisma.$transaction((tx) => createInvitationCode(tx, userId, { maxUses, expiresInDays }));
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof InvitationInvalid) return fail(error.reason, error.status);
    return fail("invitation_code_create_failed", 503);
  }
}
