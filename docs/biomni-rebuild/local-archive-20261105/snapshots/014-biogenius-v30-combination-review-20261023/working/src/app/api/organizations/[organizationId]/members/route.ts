import { NextResponse } from "next/server";
import { forbidden } from "@/lib/auth";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import { resolveOrganizationAccess } from "@/lib/organizations/scoped-access";
import { OrganizationPolicyError } from "@/lib/organizations/usage";
import {
  auditErrorCode,
  newAuditEventKey,
  newAuditRequestId,
  writeOrganizationAuditEvent,
} from "@/lib/organizations/scoped-audit";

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
 *
 * 审计：成功前先持久 success 事件（含 take/skip/count）；member 读列表写 denied
 * （role=member，身份解析成功但权限不足）；非成员/组织不存在写 denied（role=unverified）；
 * 匿名 401 不写事件。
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
    // member（非 org-admin）读成员列表 → denied（身份可信，权限不足）。
    if (!access.isOrgAdmin) {
      await writeOrganizationAuditEvent(prisma, {
        organizationId: access.organizationId,
        eventKey: newAuditEventKey(),
        actor: { kind: "user", id: userId, role: access.rbacRole },
        action: "organization.members.read",
        resourceType: "organization",
        resourceId: access.organizationId,
        outcome: "denied",
        requestId: newAuditRequestId(),
        detail: { errorCode: "members_requires_org_admin" },
      });
      return forbidden("members_requires_org_admin");
    }

    const { take, skip } = page(new URL(req.url));
    // 查询、count、分页均使用服务端解析出的 organizationId（与成员关系一致），
    // 不用 URL 原始参数作授权范围，杜绝任何路径参数与成员关系错位的可能。
    const [members, total] = await Promise.all([
      prisma.organizationMember.findMany({
        where: { organizationId: access.organizationId },
        orderBy: { createdAt: "asc" },
        take,
        skip,
        select: { userId: true, role: true, status: true },
      }),
      prisma.organizationMember.count({ where: { organizationId: access.organizationId } }),
    ]);

    // 成功响应前先持久成功事件；审计不可用不能返回已审计的 200。
    const audit = await writeOrganizationAuditEvent(prisma, {
      organizationId: access.organizationId,
      eventKey: newAuditEventKey(),
      actor: { kind: "user", id: userId, role: access.rbacRole },
      action: "organization.members.read",
      resourceType: "organization",
      resourceId: access.organizationId,
      outcome: "success",
      requestId: newAuditRequestId(),
      detail: { take, skip, count: total },
    });
    if (!audit.ok) {
      return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
    }

    return NextResponse.json({ members, total, take, skip });
  } catch (error) {
    if (error instanceof OrganizationPolicyError) {
      await writeOrganizationAuditEvent(prisma, {
        organizationId,
        eventKey: newAuditEventKey(),
        actor: { kind: "user", id: userId, role: "unverified" },
        action: "organization.members.read",
        resourceType: "organization",
        resourceId: organizationId,
        outcome: "denied",
        requestId: newAuditRequestId(),
        detail: { errorCode: auditErrorCode(error.code) },
      });
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    await writeOrganizationAuditEvent(prisma, {
      organizationId,
      eventKey: newAuditEventKey(),
      actor: { kind: "user", id: userId, role: "unverified" },
      action: "organization.members.read",
      resourceType: "organization",
      resourceId: organizationId,
      outcome: "error",
      requestId: newAuditRequestId(),
      detail: {},
    });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
