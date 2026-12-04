import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { fail, queryOf, readJsonObject } from "@/lib/admin/surface/http";
import {
  InvitationConflict,
  InvitationInvalid,
  consumeInvitationCode,
} from "@/lib/user/self-service/invitations";

export const dynamic = "force-dynamic";

/**
 * `GET|POST /api/users/invitation-codes/consume` —— 对应上游同名端点。
 *
 * GET：`?code=BIO-XXXX` 预览（不消耗名额，只回答能不能用）。
 * POST：`{code}` 真兑换 —— 事务内 CAS 占位，同一用户重复兑换幂等返回原记录。
 *
 * 两个方法都要求登录：邀请码不是公开可探测资源，避免被拿来枚举。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const code = (queryOf(req).get("code") ?? "").trim().toUpperCase();
  if (!code) return fail("code_required");
  const row = await prisma.invitationCode.findUnique({ where: { code } });
  if (!row) return fail("code_not_found", 404);
  const redeemed = await prisma.invitationCodeRedemption.findUnique({ where: { code_userId: { code, userId } } });
  const expired = Boolean(row.expiresAt && row.expiresAt.getTime() <= Date.now());
  return NextResponse.json({
    code,
    usable: !row.revokedAt && !expired && (row.usedCount < row.maxUses || Boolean(redeemed)),
    expired,
    revoked: Boolean(row.revokedAt),
    exhausted: row.usedCount >= row.maxUses,
    alreadyRedeemedByMe: Boolean(redeemed),
    remainingUses: Math.max(row.maxUses - row.usedCount, 0),
    expiresAt: row.expiresAt?.toISOString() ?? null,
  });
}

export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const code = typeof body.code === "string" ? body.code : "";
  try {
    const result = await prisma.$transaction((tx) => consumeInvitationCode(tx, userId, code));
    return NextResponse.json(result, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    if (error instanceof InvitationInvalid) return fail(error.reason, error.status);
    if (error instanceof InvitationConflict) return fail(error.reason, 409);
    return fail("invitation_code_consume_failed", 503);
  }
}
