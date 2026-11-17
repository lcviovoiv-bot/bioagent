import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { EmailChangeInvalid, requestEmailChange } from "@/lib/user/self-service/account";
import { fail, readJsonObject } from "@/lib/admin/surface/http";

export const dynamic = "force-dynamic";

/**
 * `POST /api/users/me/email/change-request` —— 对应上游同名端点。
 *
 * 建一条 30 分钟有效的 pending 记录，并作废此前的 pending（同一时刻只允许一条）。
 * 组装后的 token 只存 sha256；没有邮件通道时，非生产环境把 token 直接返回，
 * 生产环境 501 `email_transport_not_configured`。
 */
export async function POST(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const body = await readJsonObject(req);
  if (!body) return fail("invalid_body");
  const email = typeof body.email === "string" ? body.email : "";
  if (!email) return fail("email_required");
  try {
    const result = await requestEmailChange(userId, email);
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    if (error instanceof EmailChangeInvalid) return fail(error.reason, error.status);
    return fail("email_change_failed", 503);
  }
}
