import { NextResponse } from "next/server";
import { forbidden } from "@/lib/auth";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { resolveOrganizationAccess } from "@/lib/organizations/scoped-access";
import { OrganizationPolicyError } from "@/lib/organizations/usage";

export const dynamic = "force-dynamic";

function page(url: URL) {
  const take = Number(url.searchParams.get("take") ?? 25);
  const skip = Number(url.searchParams.get("skip") ?? 0);
  return {
    take: Number.isInteger(take) ? Math.max(1, Math.min(take, 100)) : 25,
    skip: Number.isInteger(skip) ? Math.max(0, Math.min(skip, 100_000)) : 0,
  };
}

/**
 * GET /api/organizations/[organizationId]/members
 *
 * 组织自助读取：仅本组织 owner（映射为 org-admin）可读取本组织分页成员。
 *  - 返回白名单字段：userId、membership role、membership status；
 *  - 不返回电话、邮箱、session 或凭据；
 *  - 查询、count、分页均带同一 organizationId 约束，杜绝跨组织泄露。
 *
 * 鉴权只来自服务端 DB 成员关系；member 读取成员列表一律 403。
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
    // 首批仅 owner（org-admin）可读取成员列表。
    if (!access.isOrgAdmin) return forbidden("members_requires_org_admin");

    const { take, skip } = page(new URL(req.url));
    const [members, total] = await Promise.all([
      prisma.organizationMember.findMany({
        where: { organizationId },
        orderBy: { createdAt: "asc" },
        take,
        skip,
        select: { userId: true, role: true, status: true },
      }),
      prisma.organizationMember.count({ where: { organizationId } }),
    ]);

    return NextResponse.json({ members, total, take, skip });
  } catch (error) {
    if (error instanceof OrganizationPolicyError) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
