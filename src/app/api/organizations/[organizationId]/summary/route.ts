import { NextResponse } from "next/server";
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

/**
 * GET /api/organizations/[organizationId]/summary
 *
 * 组织自助读取：当前登录用户读取自己所属组织的摘要。
 *  - 普通 member / org-admin 均可读本组织摘要；
 *  - 只返回白名单字段（organization id/name/slug + 当前成员 RBAC 角色）；
 *  - 不返回全局用户、财务、任务、令牌或跨组织统计。
 *
 * 鉴权只来自服务端 DB 成员关系（requireLinkedUser → resolveOrganizationAccess），
 * 请求 query/body 里的 role/org 一律不作为授权依据。
 *
 * 审计：成功前先持久 success 事件（审计不可用返回 503，不返回已审计的 200）；
 * 拒绝写 denied 事件（role=unverified，审计失败不升级权限）；匿名 401 不写事件。
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ organizationId: string }> },
) {
  let response: NextResponse;
  try { response = await scopedSummaryGET(req, ctx); }
  catch { response = NextResponse.json({ error: "unavailable" }, { status: 503 }); }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

async function scopedSummaryGET(
  req: Request,
  ctx: { params: Promise<{ organizationId: string }> },
) {
  const { organizationId } = await ctx.params;
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  try {
    // Reject known denials without competing for SQLite's write transaction.
    // A successful precheck only admits the request to the transaction, which
    // rechecks access and commits the success audit before exposing any data.
    await resolveOrganizationAccess(organizationId, userId, prisma);
    return await prisma.$transaction(async (tx) => {
      const access = await resolveOrganizationAccess(organizationId, userId, tx);
      // 成功响应前先持久成功事件；审计不可用不能返回已审计的 200。
      const audit = await writeOrganizationAuditEvent(tx, {
        organizationId: access.organizationId,
        eventKey: newAuditEventKey(),
        actor: { kind: "user", id: userId, role: access.rbacRole },
        action: "organization.summary.read",
        resourceType: "organization",
        resourceId: access.organizationId,
        outcome: "success",
        requestId: newAuditRequestId(),
        detail: {},
      });
      if (!audit.ok) {
        return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
      }
      return NextResponse.json({
        organization: {
          id: access.organizationId,
          name: access.organizationName,
          slug: access.organizationSlug,
        },
        membership: { role: access.rbacRole },
      });
    }, { isolationLevel: "Serializable", maxWait: 5_000, timeout: 15_000 });
  } catch (error) {
    if (error instanceof OrganizationPolicyError) {
      // 拒绝：写 denied 事件（role=unverified，errorCode 受控白名单）。审计失败不升级权限。
      await writeOrganizationAuditEvent(prisma, {
        organizationId,
        eventKey: newAuditEventKey(),
        actor: { kind: "user", id: userId, role: "unverified" },
        action: "organization.summary.read",
        resourceType: "organization",
        resourceId: organizationId,
        outcome: "denied",
        requestId: newAuditRequestId(),
        detail: { errorCode: auditErrorCode(error.code) },
      });
      // 统一 403，不泄露组织是否存在（access_denied / invalid_role 同一响应）。
      return NextResponse.json({ error: "forbidden" }, { status: 403 });
    }
    // 系统错误：写 error 事件。
    await writeOrganizationAuditEvent(prisma, {
      organizationId,
      eventKey: newAuditEventKey(),
      actor: { kind: "user", id: userId, role: "unverified" },
      action: "organization.summary.read",
      resourceType: "organization",
      resourceId: organizationId,
      outcome: "error",
      requestId: newAuditRequestId(),
      detail: {},
    });
    return NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
}
