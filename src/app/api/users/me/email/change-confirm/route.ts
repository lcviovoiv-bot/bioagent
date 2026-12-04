import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { EmailChangeInvalid, confirmEmailChange } from "@/lib/user/self-service/account";
import { prisma } from "@/lib/db";
import { fail, readJsonObject } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `POST /api/users/me/email/change-confirm` —— 对应上游同名端点。
 *
 * 需同时满足：token 属于当前用户、状态 pending、未过期、目标邮箱未被他人占用。
 * 确认成功后 `User.email` 落到新值，其余 pending 一律置 cancelled。
 * 过期请求会就地标成 `expired`，不留永远 pending 的僵尸记录。
 */
export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token) return fail("token_required");
  try {
    const result = await prisma.$transaction((tx) => confirmEmailChange(tx, userId, token));
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof EmailChangeInvalid) return fail(error.reason, error.status);
    return fail("email_change_confirm_failed", 503);
  }
}
