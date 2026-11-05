import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { resolveOrganizationAccess } from "@/lib/organizations/scoped-access";
import { OrganizationPolicyError } from "@/lib/organizations/usage";

export const dynamic = "force-dynamic";

/**
 * GET /api/organizations/[organizationId]/summary
 *
 * 组织自助读取：当前登录用户读取自己所属组织的摘要。
 *  - 普通 member / org-admin 均可读本组织摘要；
 *  - 只返回白名单字段（organization id/name/slug + 当前成员 RBAC 角色）；
 *  - 不返回全局用户、财务、任务、令牌或跨组织统计。
 *
 * 鉴权只来自服务端 DB 成员关系（requireUserId → resolveOrganizationAccess），
 * 请求 query/body 里的 role/org 一律不作为授权依据。
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ organizationId: string }> },
) {
  const { organizationId } = await ctx.params;
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    const access = await resolveOrganizationAccess(organizationId, userId);
    return NextResponse.json({
      organization: {
        id: access.organizationId,
        name: access.organizationName,
        slug: access.organizationSlug,
      },
      membership: { role: access.rbacRole },
    });
  } catch (error) {
    // 组织不存在 / inactive / 非成员 / 成员 inactive / 非法 role 统一 403，
    // 不泄露组织是否存在（跨组织 ID 猜测不可区分）。
    if (error instanceof OrganizationPolicyError) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
