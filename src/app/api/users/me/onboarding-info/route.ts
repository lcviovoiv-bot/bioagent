import { NextResponse } from "next/server";
import { requireUserId, unauthorized } from "@/lib/auth";
import { buildOnboardingInfo } from "@/lib/user/self-service/onboarding";

export const dynamic = "force-dynamic";

/**
 * `GET /api/users/me/onboarding-info` —— 对应上游同名端点。
 *
 * 步骤定义 + 当前状态 + 旁证信号（资料是否填过、偏好是否动过）。
 * 信号只用于前端提示，**不代用户推进游标**——那是 onboarding 端点的职责，
 * 免得“改了个时区”就被算成走完引导。
 */
export async function GET(req: Request) {
  const userId = await requireUserId(req);
  if (!userId) return unauthorized();
  const info = await buildOnboardingInfo(userId);
  return NextResponse.json(info);
}
