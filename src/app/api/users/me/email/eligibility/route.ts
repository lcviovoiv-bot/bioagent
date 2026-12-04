import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { emailEligibility } from "@/lib/user/self-service/account";

export const dynamic = "force-dynamic";

/**
 * `GET /api/users/me/email/eligibility` —— 对应上游同名端点。
 *
 * 回答三件事：现在绑的是哪个邮箱（打码）、能不能发起改绑、有没有在途申请。
 * `canStartChange=false` 表示生产环境没有配置邮件送达通道，此时申请端点会 501。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  return NextResponse.json(await emailEligibility(userId));
}
