import { NextResponse } from "next/server";
import { requireLinkedUser } from "@/lib/control/session-user";
import { prisma } from "@/lib/db";
import {
  activeOrganizationWhere,
  resolveActiveOrganization,
} from "@/lib/organizations/active-organization-server";
import {
  newAuditEventKey,
  newAuditRequestId,
  writeOrganizationAuditEvent,
} from "@/lib/organizations/scoped-audit";

export const dynamic = "force-dynamic";

/** Bounded read: the debug/self-service surface never streams unbounded history. */
const RESERVATION_LIMIT = 50;
const WINDOW_LIMIT = 31;

/**
 * GET /api/organizations/active/usage —— B6-3 batch 1（当前组织的用量/账单读取）。
 *
 * “当前组织”只来自 httpOnly cookie（`POST /api/organizations/active` 写入），
 * 每个请求都用当前 DB 成员关系重新校验（`resolveActiveOrganization`）。cookie 是
 * 选择，不是授权：伪造、过期、被撤销或组织 inactive 时一律视为“未选择”，返回
 * 409 `no_active_organization`，不读任何行。因此不存在“猜组织 id”的路径参数。
 *
 * 数据范围（查询的 where 一律由服务端解析出的 organizationId 构造）：
 *  - org-admin（DB owner）：本组织的额度窗口、预留/结算记录、额度策略；
 *  - member：只返回自己的预留/结算记录，不返回组织聚合窗口与额度策略；
 *  - 两角色都只能看到本组织行，绝不返回其它组织的数据。
 *
 * 审计：返回 200 前先持久 `organization.usage.read` success 事件；审计不可用时
 * 返回 503 `audit_unavailable`，不返回未审计的成功响应。
 */
export async function GET(req: Request) {
  let response: NextResponse;
  try {
    response = await activeUsageGET(req);
  } catch {
    response = NextResponse.json({ error: "unavailable" }, { status: 503 });
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

async function activeUsageGET(req: Request): Promise<NextResponse> {
  const userId = await requireLinkedUser(req);
  if (userId instanceof NextResponse) return userId;

  const active = await resolveActiveOrganization(req, userId);
  if (!active) return NextResponse.json({ error: "no_active_organization" }, { status: 409 });

  return prisma.$transaction(async (tx) => {
    // Re-read the membership inside the transaction snapshot: a revocation or an
    // organization deactivation between cookie validation and the row reads must
    // not leak a single row. Everything below is derived from this snapshot.
    // OrganizationMember carries scalar ids only (no relation field), so the
    // organization row is a second scoped read.
    const [membership, organization] = await Promise.all([
      tx.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: active.organizationId, userId } },
        select: { status: true, role: true },
      }),
      tx.organization.findUnique({
        where: { id: active.organizationId },
        select: { name: true, slug: true, status: true },
      }),
    ]);
    if (!membership || membership.status !== "active" || !organization || organization.status !== "active") {
      return NextResponse.json({ error: "no_active_organization" }, { status: 409 });
    }
    const role =
      membership.role === "owner" ? ("org-admin" as const)
      : membership.role === "member" ? ("member" as const)
      : null;
    if (!role) return NextResponse.json({ error: "no_active_organization" }, { status: 409 });
    const isOrgAdmin = role === "org-admin";

    // Single source of truth for the org constraint: the DB-validated active org.
    const orgWhere = activeOrganizationWhere(active);
    const reservationWhere = isOrgAdmin ? orgWhere : { ...orgWhere, userId };

    const [reservations, summary] = await Promise.all([
      tx.organizationUsageReservation.findMany({
        where: reservationWhere,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: RESERVATION_LIMIT,
        select: {
          id: true,
          userId: true,
          jobId: true,
          windowKey: true,
          timezone: true,
          reservedFen: true,
          consumedFen: true,
          status: true,
          createdAt: true,
          closedAt: true,
        },
      }),
      tx.organizationUsageReservation.aggregate({
        where: reservationWhere,
        _count: { _all: true },
        _sum: { reservedFen: true, consumedFen: true },
      }),
    ]);

    // Organization-wide aggregates are org-admin only; member sees only own rows.
    const [windows, entitlement] = isOrgAdmin
      ? await Promise.all([
          tx.organizationUsageWindow.findMany({
            where: orgWhere,
            orderBy: [{ windowKey: "desc" }],
            take: WINDOW_LIMIT,
            select: {
              id: true,
              organizationId: true,
              windowKey: true,
              timezone: true,
              reservedFen: true,
              consumedFen: true,
              activeCount: true,
            },
          }),
          tx.organizationEntitlement.findUnique({
            where: { organizationId: active.organizationId },
            select: {
              organizationId: true,
              dailyLimitFen: true,
              maxConcurrent: true,
              maxCpuCores: true,
              maxMemoryMb: true,
              timezone: true,
            },
          }),
        ])
      : [undefined, undefined];

    // Success audit before the response: an unaudited read must not become a 200.
    const audit = await writeOrganizationAuditEvent(tx, {
      organizationId: active.organizationId,
      eventKey: newAuditEventKey(),
      actor: { kind: "user", id: userId, role },
      action: "organization.usage.read",
      resourceType: "organization",
      resourceId: active.organizationId,
      outcome: "success",
      requestId: newAuditRequestId(),
      detail: { count: reservations.length, take: RESERVATION_LIMIT },
    });
    if (!audit.ok) return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });

    return NextResponse.json({
      organization: {
        id: active.organizationId,
        name: organization.name,
        slug: organization.slug,
      },
      membership: { role },
      ...(isOrgAdmin ? { entitlement: entitlement ?? null, windows: windows ?? [] } : {}),
      reservations: reservations.map((row) => ({
        ...row,
        createdAt: row.createdAt.toISOString(),
        closedAt: row.closedAt ? row.closedAt.toISOString() : null,
      })),
      summary: {
        total: summary._count._all,
        reservedFen: summary._sum.reservedFen ?? 0,
        consumedFen: summary._sum.consumedFen ?? 0,
        returned: reservations.length,
        take: RESERVATION_LIMIT,
      },
    });
  }, { isolationLevel: "Serializable", maxWait: 5_000, timeout: 15_000 });
}
